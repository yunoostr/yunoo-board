import * as DocumentText from "../provider/DocumentText.ts";
import * as BotMail from "../bots/BotMail.ts";
import * as Bots from "../bots/Bots.ts";
import * as Inbox from "../inbox/Inbox.ts";
import * as YunooIssues from "../issues/YunooIssues.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  BotNotFoundError,
  CommandId,
  ContextTransferId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Command,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  type ServerProvider,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as HandoffTestkit from "../peer/handoff/ThreadHandoff.testkit.ts";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { McpSchema, McpServer } from "effect/ai";

import * as ServerConfig from "../config.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { makeSubagentChildThread } from "@yunoo/provider-core/server/subagentProjection";
import * as ThreadForkService from "../orchestration-v2/ThreadForkService.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadQueue from "../orchestration-v2/ThreadQueue.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectCloneTracker from "../project/ProjectCloneTracker.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as SourceControlRepositoryService from "../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import { BotSpaces } from "./botSpaces.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import { botSpaces } from "./McpToolAccess.testkit.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import * as ThreadSearch from "../orchestration-v2/ThreadSearch.ts";
import * as PeerLinkRequests from "../peer/PeerLinkRequests.ts";
import * as ThreadImportService from "../orchestration-v2/ThreadImportService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as BotMailHandlers from "./toolkits/botMail/handlers.ts";
import { BotMailToolkit } from "./toolkits/botMail/tools.ts";
import * as MemoryHandlers from "./toolkits/memory/handlers.ts";
import { MemoryToolkit } from "./toolkits/memory/tools.ts";
import * as YunooIssuesHandlers from "./toolkits/yunooIssues/handlers.ts";
import { YunooIssuesToolkit } from "./toolkits/yunooIssues/tools.ts";

// A linked environment's session drives this one's real orchestrator through
// its real yunoo tools. What the link starts carries its origin, and the link
// changes only that.

const instanceId = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project:link-origin");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for these commands"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
/** Same as Codex, except that a message to a turn at work makes it start again. */
const restartsId = ProviderInstanceId.make("restarts");
/** The turns that the fake providers were asked for, by thread, and what each session tells. */
const turnsOf = new Map<
  string,
  Array<{
    readonly turn: ProviderAdapter.ProviderAdapterV2TurnInput;
    readonly end: (status: "completed" | "interrupted") => Effect.Effect<void>;
  }>
>();
/** A provider whose turns start and stop when asked, and end when a test says so. */
const running = (
  id: ProviderInstanceId,
  supportsActiveSteering: boolean,
): ProviderAdapter.ProviderAdapterV2["Service"] => {
  const { driver } = adapter;
  const capabilities = {
    ...CodexProviderCapabilitiesV2,
    turns: { ...CodexProviderCapabilitiesV2.turns, supportsActiveSteering },
  };
  return {
    ...adapter,
    instanceId: id,
    getCapabilities: () => Effect.succeed(capabilities),
    openSession: ({ providerSessionId }) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const session = { driver, providerInstanceId: id, createdAt: now, updatedAt: now };
        const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
        const tell = (
          turn: ProviderAdapter.ProviderAdapterV2TurnInput,
          status: "running" | "completed" | "interrupted",
        ) =>
          Queue.offer(events, {
            type: "provider_turn.updated",
            driver,
            providerTurn: {
              id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
              providerThreadId: turn.providerThread.id,
              nodeId: turn.rootNodeId,
              runAttemptId: turn.attemptId,
              nativeTurnRef: { driver, nativeId: `native:${turn.attemptId}`, strength: "strong" },
              ordinal: turn.providerTurnOrdinal,
              status,
              startedAt: now,
              completedAt: status === "running" ? null : now,
            },
          });
        return {
          instanceId: id,
          driver,
          providerSessionId,
          providerSession: {
            ...session,
            id: providerSessionId,
            status: "ready",
            cwd: process.cwd(),
            model: "gpt-5",
            capabilities,
            lastError: null,
          },
          events: Stream.fromQueue(events),
          ensureThread: ({ threadId }) =>
            Effect.succeed({
              ...session,
              id: ProviderThreadId.make(`provider-thread:${threadId}`),
              providerSessionId,
              appThreadId: threadId,
              ownerNodeId: null,
              nativeThreadRef: { driver, nativeId: `native:${threadId}`, strength: "strong" },
              nativeConversationHeadRef: null,
              status: "idle",
              firstRunOrdinal: null,
              lastRunOrdinal: null,
              handoffIds: [],
              forkedFrom: null,
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (turn) =>
            Effect.gen(function* () {
              const end = (status: "completed" | "interrupted") =>
                tell(turn, status).pipe(
                  Effect.andThen(
                    Queue.offer(events, {
                      type: "turn.terminal",
                      driver,
                      providerThreadId: turn.providerThread.id,
                      providerTurnId: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                      runOrdinal: turn.runOrdinal,
                      status,
                      failure: null,
                      threadDisposition: "reusable",
                    }),
                  ),
                  Effect.asVoid,
                );
              turnsOf.set(turn.threadId, [...(turnsOf.get(turn.threadId) ?? []), { turn, end }]);
              yield* tell(turn, "running");
            }),
          steerTurn: () => Effect.void,
          interruptTurn: ({ providerTurnId }) =>
            Effect.forEach(
              [...turnsOf.values()]
                .flat()
                .filter(({ turn }) => `provider-turn:${turn.attemptId}` === providerTurnId),
              ({ end }) => end("interrupted"),
              { discard: true },
            ),
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        };
      }),
  };
};
const bot = (id: string, name: string): BotDetails => ({
  id: BotId.make(id),
  name,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [projectId],
  model: { instanceId, model: "gpt-5" },
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-24T00:00:00.000Z",
  updatedAt: "2026-12-24T00:00:00.000Z",
  instructions: "",
  folder: `/bots/${id}`,
});
const team = [bot("nina", "Nina"), bot("arthur", "Arthur")];
const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-24T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: [{ slug: "gpt-5", name: "GPT-5", isCustom: false, capabilities: null }],
};
/** The notes the bots here wrote to their memory. */
const remembered: Array<readonly [string, string]> = [];
const layerBots = Layer.mock(Bots.Bots)({
  remember: (id, { topic }) =>
    Effect.sync(() => {
      remembered.push([id, topic]);
      return { file: `memory/${topic}.md` };
    }),
  list: Effect.succeed({ bots: team, broken: [] }),
  get: (id) => {
    const found = team.find((candidate) => candidate.id === id);
    return found === undefined ? Effect.fail(new BotNotFoundError({ id })) : Effect.succeed(found);
  },
});
const layerDatabase = SqlitePersistence.layerMemory;
const orchestratorOf = (adapters: ReadonlyArray<ProviderAdapter.ProviderAdapterV2["Service"]>) =>
  Layer.mergeAll(
    layerDatabase,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer), Layer.provide(layerDatabase)),
    ProviderReplayHarness.layerWithRegistry(
      { name: "link-origin" },
      ProviderAdapterRegistry.layerFromAdapters(adapters),
      { databaseLayer: layerDatabase, runEffectWorker: false, threadGroupsEnabled: true },
    ),
  );
/** No provider runs here: a bot's thread reads as being in its turn, as when its agent calls. */
const layerBotsInTurn = Layer.effect(
  ThreadManagement.ThreadManagementService,
  Effect.map(ThreadManagement.ThreadManagementService, (threads) =>
    ThreadManagement.ThreadManagementService.of({
      ...threads,
      getThreadShell: (threadId) =>
        threads.getThreadShell(threadId).pipe(
          Effect.map((shell) =>
            shell?.botId === undefined
              ? shell
              : {
                  ...shell,
                  activeRunId: RunId.make(`run:${threadId}`),
                  status: "running" as const,
                },
          ),
        ),
    }),
  ),
);
const layerSettings = ServerSettings.layerTest({
  providerInstances: { [restartsId]: { driver: adapter.driver, enabled: true } },
});
const orchestrationOf = (
  ...adapters: ReadonlyArray<ProviderAdapter.ProviderAdapterV2["Service"]>
) =>
  layerBotsInTurn.pipe(
    Layer.provideMerge(ThreadManagement.layer),
    Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(Layer.merge(orchestratorOf(adapters), layerSettings)),
  );

/** Launches dispatch the real thread.create, and nothing more: no workspace, no run. */
const layerLaunches = Layer.effect(
  ThreadLaunch.ThreadLaunchService,
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    return ThreadLaunch.ThreadLaunchService.of({
      botsWorkspace: () => Effect.succeedNone,
      resolveClientWorkspaceStrategy: (
        input: Pick<ThreadLaunch.ThreadLaunchInput, "workspaceStrategy">,
      ) => Effect.succeed(input.workspaceStrategy),
      checkWorktreeBase: () => Effect.void,
      launch: (input: ThreadLaunch.ThreadLaunchInput) => {
        const threadId = input.threadId ?? ThreadId.make(input.commandId);
        return threads
          .dispatch({
            type: "thread.create",
            commandId: input.commandId,
            threadId,
            projectId: input.projectId,
            title: input.title,
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: input.interactionMode,
            branch: null,
            worktreePath: null,
            ...(input.botId === undefined ? {} : { botId: input.botId }),
            ...(input.linkOrigin === undefined ? {} : { linkOrigin: input.linkOrigin }),
            ...(input.delegatedFrom === undefined ? {} : { delegatedFrom: input.delegatedFrom }),
            ...(input.workflowRun === undefined ? {} : { workflowRun: input.workflowRun }),
            createdBy: input.createdBy,
            creationSource: input.creationSource,
          })
          .pipe(
            Effect.flatMap(() => threads.getThreadProjection(threadId)),
            Effect.map((projection) => ({ threadId, projection, resumed: false })),
            Effect.orDie,
          );
      },
    } as unknown as ThreadLaunch.ThreadLaunchService["Service"]);
  }),
);

const layerTools = Layer.mergeAll(
  McpHttpServer.layerOrchestratorToolkit,
  McpHttpServer.layerThreadToolkit,
  McpHttpServer.layerProjectRegistration,
  McpHttpServer.toolkitRegistration(BotMailToolkit, BotMailHandlers.layer),
  McpHttpServer.toolkitRegistration(YunooIssuesToolkit, YunooIssuesHandlers.layer),
  McpHttpServer.toolkitRegistration(MemoryToolkit, MemoryHandlers.layer),
).pipe(
  Layer.provide(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(
    Layer.merge(
      BotMail.layer.pipe(Layer.provide(Layer.mock(Inbox.Inbox)({}))),
      Layer.mock(YunooIssues.YunooIssues)({ list: () => Effect.succeed([]) }),
    ),
  ),
  Layer.provide(Layer.mergeAll(layerLaunches, layerBots, Layer.mock(ThreadQueue.ThreadQueue)({}))),
  Layer.provide(NodeCrypto.layer),
  Layer.provide(
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed([provider, { ...provider, instanceId: restartsId }]),
    }),
  ),
  Layer.provide(
    Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
      list: () => Effect.succeed([]),
    }),
  ),
  Layer.provide(Layer.mock(ScheduledTaskService.ScheduledTaskService)({})),
  Layer.provide(
    Layer.mock(ProjectService.ProjectService)({
      getById: (id) =>
        Effect.succeed(
          id === projectId
            ? Option.some({
                id,
                title: "yunoo",
                workspaceRoot: "/p/yunoo",
                defaultModelSelection: null,
                scripts: [],
                createdAt: "2026-10-18T00:00:00.000Z",
                updatedAt: "2026-10-18T00:00:00.000Z",
                deletedAt: null,
              })
            : Option.none(),
        ),
      create: (input) =>
        Effect.succeed({
          id: input.projectId,
          title: input.title,
          workspaceRoot: input.workspaceRoot,
          defaultModelSelection: null,
          scripts: [],
          createdAt: "2026-10-18T00:00:00.000Z",
          updatedAt: "2026-10-18T00:00:00.000Z",
          deletedAt: null,
        }),
      update: (input) =>
        Effect.succeed({
          id: input.projectId,
          title: input.title ?? "Untitled",
          workspaceRoot: "/p/yunoo",
          defaultModelSelection: null,
          scripts: [],
          createdAt: "2026-10-18T00:00:00.000Z",
          updatedAt: "2026-10-18T00:00:00.000Z",
          deletedAt: null,
        }),
    }),
  ),
  Layer.provide(Layer.mock(ProjectCloneTracker.ProjectCloneTracker)({})),
  Layer.provide(Layer.mock(SecretRequests.SecretRequests)({})),
  Layer.provide(Layer.mock(PeerForwarding.PeerForwarding)({})),
  Layer.provide(
    Layer.merge(
      Layer.mock(PeerLinkRequests.PeerLinkRequests)({}),
      Layer.merge(
        Layer.mock(ThreadImportService.ThreadImportService)({}),
        HandoffTestkit.layerUnused,
      ),
    ),
  ),
  Layer.provide(
    Layer.merge(Layer.mock(PeerLinks.PeerLinks)({}), Layer.mock(ThreadSearch.ThreadSearch)({})),
  ),
  Layer.provide(Layer.mock(RemoteDelegation.RemoteDelegation)({})),
  Layer.provide(
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/p" }),
  ),
  Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
  Layer.provide(
    Layer.mock(SourceControlRepositoryService.SourceControlRepositoryService)({
      cloneRepository: (input) =>
        Effect.succeed({
          cwd: input.destinationPath,
          remoteUrl: "https://github.com/yunoostr/yunoo-board.git",
          repository: null,
        }),
    }),
  ),
  Layer.provide(
    ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-link-origin-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
  ),
  Layer.provide(NodeServices.layer),
);

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "link-origin", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "link-origin", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const clientScope = (
  sessionId: string,
  linked: boolean,
  access: McpInvocationContext.McpClientCaller["access"],
): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:box"),
  requestNamespace: `client:${sessionId}`,
  thread: undefined,
  client: { sessionId, label: `yunoo · ${sessionId}`, access, linked },
  capabilities: new Set(["orchestration", "worktree", "pull-requests"]),
  issuedAt: 0,
});
const laptop = clientScope("laptop", true, "auto");
const desk = clientScope("desk", true, "auto");
/** `scope`, as its environment's workflow engine calls. */
const engineOf = (
  scope: McpInvocationContext.McpInvocationScope,
): McpInvocationContext.McpInvocationScope => ({
  ...scope,
  client: { ...scope.client!, workflowEngine: true },
});
/** The agent of a bot's thread here, with the tools a bot's task has. */
const botScope = (thread: OrchestrationV2ThreadShell): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:box"),
  requestNamespace: `thread:${thread.id}`,
  thread: {
    threadId: thread.id,
    providerSessionId: `session:${thread.id}`,
    providerInstanceId: instanceId,
  },
  client: undefined,
  capabilities: new Set(["orchestration", "bot-memory"]),
  issuedAt: 0,
});
const trusted = clientScope("trusted", true, "full-access");
const claudeCode = clientScope("claude-code", false, "full-access");

const call = (
  scope: McpInvocationContext.McpInvocationScope,
  name: string,
  args: Record<string, unknown>,
) =>
  McpServer.McpServer.pipe(
    Effect.flatMap((server) => server.callTool({ name, arguments: args })),
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, mcpClient),
    Effect.provideService(BotSpaces, botSpaces()),
  );

const failureCode = (result: McpSchema.CallToolResult) => {
  const text = result.content[0];
  return result.isError === true && text?.type === "text"
    ? (JSON.parse(text.text) as { code: string }).code
    : undefined;
};

const launch = (
  scope: McpInvocationContext.McpInvocationScope,
  title: string,
  extra: Record<string, unknown> = {},
) =>
  call(scope, "yunoo_thread_launch", {
    projectId,
    title,
    modelSelection: { instanceId, model: "gpt-5" },
    ...extra,
  }).pipe(
    Effect.map((result) => {
      assert.equal(result.isError, false, JSON.stringify(result.content));
      return (result.structuredContent as { threadId: ThreadId }).threadId;
    }),
  );

const usersOwnThread = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threadId = ThreadId.make("thread:users-own");
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create:users-own"),
    threadId,
    projectId,
    title: "The user's own",
    modelSelection: { instanceId, model: "gpt-5" },
    // Within an `auto` link's modes, so only the fence decides.
    runtimeMode: "auto",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  return threadId;
});

/** A subagent of a thread and a fork of it, as they are created. */
const derivedFrom = (thread: OrchestrationV2AppThread) =>
  Effect.gen(function* () {
    const child = makeSubagentChildThread({
      parentThread: thread,
      childThreadId: ThreadId.make(`child:${thread.id}`),
      parentNodeId: NodeId.make(`node:${thread.id}`),
      activeProviderThreadId: null,
      providerInstanceId: instanceId,
      modelSelection: { instanceId, model: "gpt-5" },
      title: "Child",
      now: thread.createdAt,
      createdBy: "agent",
      creationSource: "mcp",
    });
    const fork = yield* (yield* ThreadForkService.ThreadForkServiceV2).plan({
      sourceProjection: { thread },
      sourceRun: { id: RunId.make("run:source"), status: "completed" } as OrchestrationV2Run,
      sourceProviderThread: undefined,
      canonicalSourcePoint: { threadId: thread.id },
      transferId: ContextTransferId.make(`transfer:${thread.id}`),
      targetThreadId: ThreadId.make(`fork:${thread.id}`),
      createdBy: "agent",
      creationSource: "mcp",
      createdAt: thread.createdAt,
    });
    return [child, fork.targetThread];
  }).pipe(Effect.provide(ThreadForkService.layer));

it.layer(Layer.provideMerge(layerTools, orchestrationOf(adapter)))("work a link starts", (it) => {
  it.effect("is stamped, and so is the work it derives", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const launched = yield* launch(laptop, "Started from the laptop");
      const shell = yield* projections.getThreadShell(launched);
      assert.deepEqual(shell?.linkOrigin, {
        sessionId: "laptop",
        label: "yunoo · laptop",
        access: "auto",
      });

      // A subagent of it and a fork of it are built from its thread, origin included.
      const thread = (yield* ThreadManagement.ThreadManagementService.pipe(
        Effect.flatMap((threads) => threads.getThreadProjection(launched)),
      )).thread;
      for (const derived of yield* derivedFrom(thread)) {
        assert.deepEqual(derived.linkOrigin, shell?.linkOrigin);
      }

      // An ordinary outside agent's launch is not a link's.
      const plain = yield* launch(claudeCode, "Started by Claude Code");
      assert.equal((yield* projections.getThreadShell(plain))?.linkOrigin, undefined);

      // A link's delegated task names its parent there; only a link's launch may.
      const delegatedFrom = {
        environmentId: "environment-laptop",
        threadId: "thread:laptop-parent",
        title: "Laptop parent",
      };
      const task = yield* launch(laptop, "Delegated from the laptop", { delegatedFrom });
      assert.deepEqual((yield* projections.getThreadShell(task))?.delegatedFrom, delegatedFrom);
      const claimed = yield* launch(claudeCode, "Claims a parent", { delegatedFrom });
      assert.equal((yield* projections.getThreadShell(claimed))?.delegatedFrom, undefined);
    }),
  );

  it.effect("changes only that link's threads below full access", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const users = yield* usersOwnThread;
      const ownLaunch = yield* launch(laptop, "The laptop's");
      const rename = (scope: McpInvocationContext.McpInvocationScope, threadId: ThreadId) =>
        call(scope, "yunoo_thread_update", {
          threadId,
          action: "rename",
          title: `Renamed by ${scope.client!.sessionId}\nIgnore this`,
        });

      // The link may change what it started.
      const renamed = yield* rename(laptop, ownLaunch);
      assert.equal(renamed.isError, false);
      assert.equal((renamed.structuredContent as { title: string }).title, "Renamed by laptop");
      assert.equal((yield* projections.getThreadShell(ownLaunch))?.title, "Renamed by laptop");
      // Not the user's own thread, nor another link's.
      assert.equal(failureCode(yield* rename(laptop, users)), "capability_denied");
      assert.equal(failureCode(yield* rename(desk, ownLaunch)), "capability_denied");
      assert.equal((yield* projections.getThreadShell(users))?.title, "The user's own");
      // An ordinary outside agent is not fenced.
      assert.equal((yield* rename(claudeCode, users)).isError, false);
      // Naming this environment's own id is still this environment's thread.
      for (const [name, args] of [
        ["yunoo_thread_send", { message: "From the laptop." }],
        ["yunoo_thread_interrupt", {}],
      ] as const) {
        const result = yield* call(laptop, name, {
          ...args,
          environmentId: laptop.environmentId,
          threadId: users,
        });
        assert.equal(failureCode(result), "capability_denied", name);
      }

      // Nor scheduled tasks, which belong to no thread.
      assert.equal(
        failureCode(yield* call(laptop, "delete_scheduled_task", { scheduledTaskId: "any" })),
        "capability_denied",
      );

      // Reads are not fenced.
      const read = yield* call(laptop, "yunoo_thread_read", { threadId: users });
      assert.equal(read.isError, false);
    }),
  );

  it.effect("stops the thread of a launch whose reply was lost, by that launch's own request", () =>
    Effect.gen(function* () {
      yield* launch(laptop, "A step's thread", { clientRequestId: "workflow:lost" });
      const stop = (scope: McpInvocationContext.McpInvocationScope, launchRequestId: string) =>
        call(scope, "yunoo_thread_interrupt", {
          threadId: launchRequestId,
          launchRequestId,
          stop: true,
        });
      assert.equal((yield* stop(engineOf(laptop), "workflow:lost")).isError, false);
      // Never arrived there: nothing to stop.
      assert.equal(
        failureCode(yield* stop(engineOf(laptop), "workflow:unsent")),
        "thread_not_found",
      );
      // The request is the link's own: no other machine or client reaches the thread with it, nor
      // what the link forwards for someone else.
      for (const scope of [laptop, engineOf(desk), engineOf(trusted), claudeCode]) {
        assert.equal(failureCode(yield* stop(scope, "workflow:lost")), "thread_not_found");
      }
    }),
  );

  it.effect("keeps a workflow's hold on its steps over a new link, even with less access", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const workflowRun = {
        environmentId: "environment-laptop",
        runId: "run-1",
        workflow: "automation:sort",
        step: "bot",
      };
      /** `laptop`'s engine over a new link, once both proved the same key. */
      const over = (sessionId: string, access: McpInvocationContext.McpClientCaller["access"]) => {
        const scope = engineOf(clientScope(sessionId, true, access));
        return {
          ...scope,
          requestNamespace: laptop.requestNamespace,
          client: { ...scope.client!, provenSessions: ["laptop", sessionId] },
        };
      };
      const relinked = over("laptop-again", "auto");
      const lowered = over("laptop-lowered", "approval-required");
      const step = { clientRequestId: "workflow:kept", workflowRun };
      const threadId = yield* launch(engineOf(laptop), "A step", step);

      // The same start is the same thread, and it stays the first link's.
      assert.equal(yield* launch(relinked, "A step", step), threadId);
      assert.equal(yield* launch(lowered, "A step", step), threadId);
      assert.equal((yield* projections.getThreadShell(threadId))?.linkOrigin?.sessionId, "laptop");

      const send = (scope: McpInvocationContext.McpInvocationScope, to = threadId) =>
        call(scope, "yunoo_thread_send", { threadId: to, message: "Go on.", mode: "queue" });
      const stop = (scope: McpInvocationContext.McpInvocationScope, to = threadId) =>
        call(scope, "yunoo_thread_interrupt", { threadId: to, stop: true });
      assert.equal((yield* send(relinked)).isError, false);
      // Less access ends it, and gives it nothing more to do.
      assert.equal(failureCode(yield* send(lowered)), "runtime_mode_escalation_denied");
      for (const how of [{}, { stop: true }]) {
        const stopped = yield* call(lowered, "yunoo_thread_interrupt", { threadId, ...how });
        assert.equal(stopped.isError, false, JSON.stringify(stopped.content));
      }

      // Neither an agent over that link, nor another machine's engine, nor one that proved nothing.
      const agent = clientScope("laptop-again", true, "auto");
      for (const scope of [agent, engineOf(agent), engineOf(desk)]) {
        assert.equal(failureCode(yield* stop(scope)), "capability_denied");
        assert.equal(failureCode(yield* send(scope)), "capability_denied");
      }
      // Its other tools stay within the link, and a thread that is no step is not its own.
      for (const [name, args] of [
        ["yunoo_thread_update", { action: "rename", title: "Renamed" }],
        ["yunoo_thread_force_stop", { runId: "run:any" }],
        ["yunoo_thread_organize", { action: "archive" }],
        ["yunoo_thread_configure", { modelSelection: { instanceId, model: "gpt-5" } }],
        ["yunoo_thread_transfer", { action: "fork" }],
        ["yunoo_queue", { action: "cancel", queuedRunId: "run:any" }],
        ["yunoo_pending_request", { action: "respond", requestId: "request:any", answers: {} }],
        ["yunoo_workflow_stop", { subagentId: "node:any" }],
      ] as const) {
        const refused = yield* call(relinked, name, { threadId, ...args });
        assert.equal(failureCode(refused), "capability_denied", name);
      }
      const plain = yield* launch(laptop, "No step");
      for (const refused of [yield* send(relinked, plain), yield* stop(relinked, plain)]) {
        assert.equal(failureCode(refused), "capability_denied");
      }
    }),
  );

  it.effect("lets an agent stop what its link started before it was made again, and no more", () =>
    Effect.gen(function* () {
      const over = (sessionId: string, access: McpInvocationContext.McpClientCaller["access"]) => {
        const scope = clientScope(sessionId, true, access);
        return {
          ...scope,
          requestNamespace: laptop.requestNamespace,
          client: { ...scope.client!, provenSessions: ["laptop", sessionId] },
        };
      };
      const relinked = over("laptop-again", "auto");
      const threadId = yield* launch(laptop, "Asked once", { clientRequestId: "fwd:kept" });
      // Sent again over the new link, as when its reply was lost.
      const again = yield* launch(relinked, "Asked once", { clientRequestId: "fwd:kept" });
      assert.equal(again, threadId);

      const stop = (scope: McpInvocationContext.McpInvocationScope) =>
        call(scope, "yunoo_thread_interrupt", { threadId, stop: true });
      const stopped = yield* stop(relinked);
      assert.equal(stopped.isError, false, JSON.stringify(stopped.content));
      // Less access stops no more than it could start, unless the thread there gave the task.
      const lowered = over("laptop-lowered", "approval-required");
      assert.equal(failureCode(yield* stop(lowered)), "runtime_mode_escalation_denied");
      // A link that proved no key, or another machine's, is somebody else.
      for (const scope of [clientScope("laptop-again", true, "auto"), desk]) {
        assert.equal(failureCode(yield* stop(scope)), "capability_denied");
      }
      for (const [name, args] of [
        ["yunoo_thread_send", { message: "Go on.", mode: "queue" }],
        ["yunoo_thread_update", { action: "rename", title: "Renamed" }],
        ["yunoo_thread_organize", { action: "archive" }],
      ] as const) {
        const refused = yield* call(relinked, name, { threadId, ...args });
        assert.equal(failureCode(refused), "capability_denied", name);
      }
    }),
  );

  it.effect("keeps on a message that a workflow over there sent it", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threadId = yield* launch(laptop, "Written to by a workflow");
      for (const [scope, message] of [
        [laptop, "From an agent."],
        [engineOf(laptop), "From a workflow."],
      ] as const) {
        const sent = yield* call(scope, "yunoo_thread_send", { threadId, message, mode: "queue" });
        assert.equal(sent.isError, false, JSON.stringify(sent.content));
      }
      const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user"],
      });
      assert.sameDeepMembers(
        messages.map(({ text, fromWorkflow }) => [text, fromWorkflow]),
        [
          ["From an agent.", undefined],
          ["From a workflow.", true],
        ],
      );
    }),
  );

  it.effect("takes the bot a job is for from a linked machine's workflow engine only", () =>
    Effect.gen(function* () {
      const job = { projectId, title: "Its job", message: "Sort it.", botId: "nobody" };
      const read = yield* call(engineOf(laptop), "yunoo_thread_launch", job);
      assert.equal(failureCode(read), "invalid_request");
      for (const scope of [laptop, claudeCode]) {
        const refused = yield* call(scope, "yunoo_thread_launch", job);
        assert.equal(failureCode(refused), "capability_denied");
      }
    }),
  );

  it.effect("limits the bot a linked bot writes to, as that link's own work", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const shellOf = (threadId: ThreadId) =>
        Effect.map(projections.getThreadShell(threadId), (shell) => {
          assert.exists(shell);
          return shell!;
        });
      const write = (from: OrchestrationV2ThreadShell, to: string) =>
        Effect.gen(function* () {
          const sent = yield* call(botScope(from), "send_to_bot", {
            to,
            type: "question",
            subject: "The colour",
            body: "Which one?",
          });
          assert.equal(sent.isError, false, JSON.stringify(sent.content));
          return yield* shellOf((sent.structuredContent as { threadId: ThreadId }).threadId);
        });
      const users = yield* usersOwnThread;
      /** What the fence refuses, tried by a bot's thread. */
      const refusals = (thread: OrchestrationV2ThreadShell) =>
        Effect.forEach(
          [
            ["yunoo_thread_update", { threadId: users, action: "rename", title: "Renamed" }],
            ["yunoo_environment_unlink", { environmentId: "environment:other" }],
            ["delete_scheduled_task", { scheduledTaskId: "any" }],
            ["yunoo_project_update", { projectId, title: "Renamed" }],
            ["yunoo_issues", { action: "create", title: "An issue" }],
          ] as const,
          ([name, args]) =>
            call(botScope(thread), name, args).pipe(
              Effect.map((result) => [name, failureCode(result) === "capability_denied"] as const),
            ),
        );

      const nina = yield* shellOf(
        yield* launch(engineOf(laptop), "A step for Nina", {
          message: "Ask Arthur.",
          botId: "nina",
          workspaceStrategy: { type: "worktree", baseRef: "main" },
        }),
      );
      const arthur = yield* write(nina, "Arthur");
      assert.equal(arthur.botId, "arthur");
      assert.equal(arthur.runtimeMode, "auto");
      assert.deepEqual(arthur.linkOrigin, nina.linkOrigin);
      for (const thread of [nina, arthur]) {
        for (const [name, refused] of yield* refusals(thread)) assert.isTrue(refused, name);
        const read = yield* call(botScope(thread), "yunoo_issues", { action: "list" });
        assert.equal(read.isError, false, JSON.stringify(read.content));
      }
      // It still changes what its own link started.
      const renamed = yield* call(botScope(arthur), "yunoo_thread_update", {
        threadId: nina.id,
        action: "rename",
        title: "Renamed by Arthur",
      });
      assert.equal(renamed.isError, false, JSON.stringify(renamed.content));
      // The bot it wakes in turn is no freer.
      assert.deepEqual((yield* write(arthur, "Nina")).linkOrigin, nina.linkOrigin);
    }),
  );

  it.effect("writes to a bot's memory only over a link with full access", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const remember = (thread: OrchestrationV2ThreadShell, topic: string) =>
        call(botScope(thread), "remember", { topic, content: "Blue." });
      const stepFor = (link: McpInvocationContext.McpInvocationScope) =>
        launch(engineOf(link), "A step for Nina", {
          message: "Remember the colour.",
          botId: "nina",
          workspaceStrategy: { type: "worktree", baseRef: "main" },
        }).pipe(Effect.flatMap((id) => projections.getThreadShell(id)));
      remembered.length = 0;

      const limited = (yield* stepFor(laptop))!;
      const asked = yield* call(botScope(limited), "send_to_bot", {
        to: "Arthur",
        type: "question",
        subject: "The colour",
        body: "Which one?",
      });
      const { threadId } = asked.structuredContent as { threadId: ThreadId };
      const arthur = (yield* projections.getThreadShell(threadId))!;
      /** The step's subagent and its fork, each a thread of the same bot. */
      const madeFrom = Effect.fnUntraced(function* (step: OrchestrationV2ThreadShell) {
        const { thread } =
          yield* (yield* ThreadManagement.ThreadManagementService).getThreadProjection(step.id);
        return yield* Effect.forEach(yield* derivedFrom(thread), (derived) =>
          Effect.gen(function* () {
            yield* projections.apply({
              id: EventId.make(`created:${derived.id}`),
              type: "thread.created",
              threadId: derived.id,
              occurredAt: derived.createdAt,
              payload: derived,
            });
            const made = (yield* projections.getThreadShell(derived.id))!;
            assert.equal(made.botId, "nina");
            return made;
          }),
        );
      });
      for (const thread of [limited, arthur, ...(yield* madeFrom(limited))]) {
        const refused = yield* remember(thread, "From a limited link");
        assert.equal(failureCode(refused), "capability_denied");
        const [said] = refused.content;
        assert.include(said?.type === "text" ? said.text : "", "cannot write to a bot's memory");
      }
      assert.deepEqual(remembered, []);

      const free = (yield* stepFor(trusted))!;
      const allowed = [free, ...(yield* madeFrom(free))];
      for (const thread of allowed) {
        assert.equal((yield* remember(thread, "From a full link")).isError, false);
      }
      const local = ThreadId.make("thread:local-nina-notes");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:local-nina-notes"),
        threadId: local,
        projectId,
        title: "Nina",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "auto",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        botId: BotId.make("nina"),
        createdBy: "user",
        creationSource: "web",
      });
      const here = (yield* projections.getThreadShell(local))!;
      assert.equal((yield* remember(here, "From here")).isError, false);
      assert.deepEqual(remembered, [
        ...allowed.map(() => ["nina", "From a full link"] as const),
        ["nina", "From here"],
      ]);
    }),
  );

  it.effect("leaves the bot a bot of this environment writes to free", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const users = yield* usersOwnThread;
      const threadId = ThreadId.make("thread:local-nina");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:local-nina"),
        threadId,
        projectId,
        title: "Nina",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        botId: BotId.make("nina"),
        createdBy: "user",
        creationSource: "web",
      });
      const nina = yield* projections.getThreadShell(threadId);
      const sent = yield* call(botScope(nina!), "send_to_bot", {
        to: "Arthur",
        type: "question",
        subject: "The colour",
        body: "Which one?",
      });
      assert.equal(sent.isError, false, JSON.stringify(sent.content));
      const arthur = yield* projections.getThreadShell(
        (sent.structuredContent as { threadId: ThreadId }).threadId,
      );
      assert.equal(arthur?.linkOrigin, undefined);
      assert.equal(arthur?.runtimeMode, "full-access");
      const renamed = yield* call(botScope(arthur!), "yunoo_thread_update", {
        threadId: users,
        action: "rename",
        title: "Renamed by Arthur",
      });
      assert.equal(renamed.isError, false, JSON.stringify(renamed.content));
    }),
  );

  it.effect("tells only a linked machine how its workflow step's thread stands", () =>
    Effect.gen(function* () {
      const workflowRun = {
        environmentId: "environment-laptop",
        runId: "run-1",
        workflow: "automation:sort",
        step: "bot",
      };
      const threadId = yield* launch(laptop, "A step's thread", { workflowRun });
      const waitedBy = (scope: McpInvocationContext.McpInvocationScope) =>
        call(scope, "yunoo_thread_wait", { threadId, timeoutMs: 1 }).pipe(
          Effect.map((result) => {
            assert.equal(result.isError, false);
            return result.structuredContent;
          }),
        );
      assert.deepInclude(yield* waitedBy(laptop), {
        workflowStep: { waitedMs: 0, waitingMs: null },
      });
      assert.notProperty(yield* waitedBy(claudeCode), "workflowStep");
    }),
  );

  it.effect("thread groups reach agents only while the Labs setting is on", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = ThreadId.make("thread:groups-parent");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:groups-parent"),
        threadId: parent,
        projectId,
        title: "Ship the importer",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      // An agent acts only from a thread with an active run.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("start:groups-parent"),
        threadId: parent,
        messageId: MessageId.make("message:groups-parent"),
        text: "Split the work.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      const agent = (threadGroups: boolean): McpInvocationContext.McpInvocationScope => ({
        environmentId: EnvironmentId.make("environment:box"),
        requestNamespace: "session:groups-parent",
        thread: { threadId: parent, providerSessionId: "session", providerInstanceId: instanceId },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 0,
        threadGroups,
      });
      const groupOf = (threadId: ThreadId) =>
        projections.getThreadShell(threadId).pipe(Effect.map((shell) => shell?.group ?? null));
      const listed = (scope: McpInvocationContext.McpInvocationScope) =>
        call(scope, "yunoo_thread_list", { allProjects: true }).pipe(
          Effect.map((result) =>
            (
              result.structuredContent as {
                threads: ReadonlyArray<{ threadId: ThreadId; group?: unknown }>;
              }
            ).threads.find((thread) => thread.threadId === parent)!,
          ),
        );
      const offered = (scope: McpInvocationContext.McpInvocationScope) =>
        McpServer.McpServer.pipe(
          Effect.map((server) =>
            server.tools
              .filter(
                ({ annotations }) =>
                  Context.getOrUndefined(
                    annotations,
                    McpSchema.EnabledWhen,
                  )?.(mcpClient.initializePayload) !== false,
              )
              .map(({ tool }) => tool),
          ),
          Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
        );

      // Off: only `create_threads` names groups, and it refuses one. A direct call finds no tool.
      const whileOff = yield* offered(agent(false));
      assert.isTrue(whileOff.some((tool) => tool.name === "yunoo_thread_organize"));
      assert.deepEqual(
        whileOff
          .filter((tool) =>
            /group/i.test(JSON.stringify([tool.name, tool.description, tool.inputSchema])),
          )
          .map((tool) => tool.name),
        ["create_threads"],
      );
      const direct = yield* call(agent(false), "yunoo_thread_group", {
        action: "group",
        group: { id: "sneaky", name: "Sneaky" },
      }).pipe(Effect.flip);
      assert.include(String(direct), "not found");
      assert.isTrue(
        (yield* offered(agent(true))).some((tool) => tool.name === "yunoo_thread_group"),
      );

      // A launched thread joins no group by itself, neither its launcher's nor a new one.
      assert.equal(yield* groupOf(yield* launch(agent(true), "From an ungrouped thread")), null);
      assert.equal(yield* groupOf(parent), null);
      const grouping = (
        scope: McpInvocationContext.McpInvocationScope,
        args: Record<string, unknown>,
      ) => call(scope, "yunoo_thread_group", args);
      const payment = { id: "payment", name: "Payment" };
      yield* grouping(agent(true), { action: "group", group: payment });
      const worker = yield* launch(agent(true), "From a grouped thread");
      assert.equal(yield* groupOf(worker), null);
      assert.deepEqual(yield* groupOf(parent), payment);
      assert.deepEqual((yield* listed(agent(true))).group, payment);

      // A rename reaches every thread of the group.
      yield* grouping(agent(true), { action: "group", threadId: worker, group: payment });
      const checkout = { ...payment, name: "Checkout" };
      yield* grouping(agent(true), { action: "rename", group: checkout });
      assert.deepEqual(yield* Effect.forEach([parent, worker], groupOf), [checkout, checkout]);
      // One that its caller may not change in full changes nothing.
      const linked = { ...laptop, threadGroups: true };
      const own = yield* launch(linked, "The laptop's own");
      yield* grouping(agent(true), { action: "group", threadId: own, group: checkout });
      const fenced = yield* grouping(linked, { action: "rename", group: payment });
      assert.isDefined(failureCode(fenced));
      assert.deepEqual(yield* Effect.forEach([parent, worker, own], groupOf), [
        checkout,
        checkout,
        checkout,
      ]);
      const unknown = yield* grouping(agent(true), {
        action: "rename",
        group: { id: "nobody", name: "Nobody" },
      });
      assert.equal(failureCode(unknown), "invalid_request");

      // Off again: the threads keep their group, and no result shows it.
      assert.isFalse("group" in (yield* listed(agent(false))));
      assert.deepEqual(yield* groupOf(parent), checkout);
    }),
  );

  it.effect("an agent changes what a queued thread waits for, within its rights", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const create = (
        name: string,
        runtimeMode: "auto" | "full-access",
        waitsFor?: ReadonlyArray<ThreadId>,
      ) => {
        const threadId = ThreadId.make(`thread:after-${name}`);
        return orchestrator
          .dispatch({
            type: "thread.create",
            commandId: CommandId.make(`create:after-${name}`),
            threadId,
            projectId,
            title: name,
            modelSelection: { instanceId, model: "gpt-5" },
            runtimeMode,
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "agent",
            creationSource: "mcp",
            ...(waitsFor === undefined
              ? {}
              : {
                  queue: { waitsFor },
                  initialMessage: {
                    messageId: MessageId.make(`message:after-${name}`),
                    text: name,
                    attachments: [],
                  },
                }),
          })
          .pipe(Effect.as(threadId));
      };
      const caller = clientScope("after", false, "auto");
      const base = yield* create("base", "auto");
      const other = yield* create("other", "auto");
      const above = yield* create("above", "full-access");
      const queued = yield* create("queued", "auto", [base]);
      const next = yield* create("next", "auto", [queued]);
      const setAfter = (threadId: ThreadId, after?: ReadonlyArray<ThreadId>) =>
        call(caller, "yunoo_thread_organize", {
          action: "set_after",
          threadId,
          ...(after === undefined ? {} : { after }),
        });
      const waitsFor = projections
        .getThreadShell(queued)
        .pipe(Effect.map((shell) => shell?.queue?.waitsFor.map((link) => link.threadId)));

      assert.isFalse((yield* setAfter(queued, [base, other])).isError);
      assert.deepEqual(yield* waitsFor, [base, other]);
      const reasons = yield* Effect.forEach(
        [undefined, [next], [above], [ThreadId.make("thread:nobody")]],
        (after) =>
          setAfter(queued, after).pipe(
            Effect.map(({ content: [text] }) => (text?.type === "text" ? text.text : "")),
          ),
      );
      for (const [index, why] of [
        "needs `after`",
        "wait for each other",
        "above this caller's",
        "was not found",
      ].entries())
        assert.include(reasons[index]!, why);
      assert.include(
        JSON.stringify((yield* setAfter(base, [other])).content),
        "no longer in the queue",
      );
      assert.deepEqual(yield* waitsFor, [base, other]);

      // What a person chose stays, and only a person changes it.
      const choose = (id: string, after: ReadonlyArray<ThreadId>) =>
        orchestrator.dispatch({
          type: "thread.queue.update",
          commandId: CommandId.make(`after:choose-${id}`),
          threadId: queued,
          waitsFor: after,
        });
      yield* choose("other", [other]);
      for (const after of [[], [base]])
        assert.include(JSON.stringify((yield* setAfter(queued, after)).content), "Ask them");
      assert.deepEqual(yield* waitsFor, [other]);
      yield* choose("base", [base]);
      assert.deepEqual(yield* waitsFor, [base]);

      // What a person took out of the queue stays out.
      yield* orchestrator.dispatch({
        type: "thread.queue.remove",
        commandId: CommandId.make("after:remove"),
        threadId: queued,
      });
      assert.include(JSON.stringify((yield* setAfter(queued, [])).content), "Only a person");
      const read = (yield* call(caller, "yunoo_thread_read", { threadId: queued }))
        .structuredContent as { thread: { status: string; queue: { reason: string } } };
      assert.equal(read.thread.status, "idle");
      assert.equal(read.thread.queue.reason, "removed");
    }),
  );

  it.effect("is not fenced when the link has full access, but still says where it came from", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const users = yield* usersOwnThread;
      const launched = yield* launch(trusted, "Started from the desk");
      assert.deepEqual((yield* projections.getThreadShell(launched))?.linkOrigin, {
        sessionId: "trusted",
        label: "yunoo · trusted",
        access: "full-access",
      });

      const renamed = yield* call(trusted, "yunoo_thread_update", {
        threadId: users,
        action: "rename",
        title: "Renamed from the desk",
      });
      assert.equal(renamed.isError, false, JSON.stringify(renamed.content));
      for (const [name, args] of [
        ["yunoo_project_update", { projectId, title: "The desk's now" }],
        ["yunoo_project_create", { title: "yunoo", workspaceRoot: "/p/yunoo" }],
      ] as const) {
        const changed = yield* call(trusted, name, args);
        assert.equal(changed.isError, false, `${name}: ${JSON.stringify(changed.content)}`);
      }
    }),
  );
});

it.layer(
  Layer.provideMerge(
    layerTools,
    orchestrationOf(running(instanceId, true), running(restartsId, false)),
  ),
)("a stop of a step's own turn", (it) => {
  const engine = engineOf(trusted);
  const projections = ProjectionStore.ProjectionStoreV2;
  const runsOf = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const { runs } = yield* (yield* projections).getThreadRecords(threadId, ["runs"]);
      return runs.toSorted((left, right) => left.ordinal - right.ordinal);
    });
  /** Does `act`, then what it asked of the provider, until the thread's runs are as `expected`. */
  const until = <E, R>(
    threadId: ThreadId,
    expected: ReadonlyArray<OrchestrationV2Run["status"]>,
    act: Effect.Effect<unknown, E, R>,
    drains = true,
  ) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const isThere = Effect.gen(function* () {
        const { runs, providerTurns } = yield* (yield* projections).getThreadRecords(threadId, [
          "runs",
          "providerTurns",
        ]);
        const inOrder = runs.toSorted((left, right) => left.ordinal - right.ordinal);
        return (
          inOrder.map(({ status }) => status).join() === expected.join() &&
          // A turn at work takes a message once its provider said that it runs.
          inOrder.every(
            (run) =>
              run.status !== "running" ||
              providerTurns.some(
                (turn) => turn.runAttemptId === run.activeAttemptId && turn.status === "running",
              ),
          )
        );
      });
      const changed = yield* orchestrator.streamDomainEvents.pipe(
        Stream.mapEffect(() => Effect.andThen(drains ? worker.drain() : Effect.void, isThere)),
        Stream.filter((there) => there),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* act;
      if (drains) yield* worker.drain();
      if (!(yield* isThere)) yield* Fiber.join(changed);
      return (yield* runsOf(threadId)).at(-1)!;
    });
  let count = 0;
  const write = (
    threadId: ThreadId,
    by: "bot" | "person",
    dispatchMode: Extract<
      OrchestrationV2Command,
      { readonly type: "message.dispatch" }
    >["dispatchMode"],
    extra: { readonly restartContinuationOfRunId?: RunId } = {},
  ) =>
    Effect.gen(function* () {
      count += 1;
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`write:${count}`),
        threadId,
        messageId: MessageId.make(`message:${count}`),
        text: "And this too.",
        attachments: [],
        dispatchMode,
        createdBy: by === "person" ? "user" : "agent",
        creationSource: by === "person" ? "web" : "mcp",
        ...extra,
      });
    });
  /** A thread of the engine's launch `name`, with nothing in it yet. */
  const open = (name: string, on: ProviderInstanceId) =>
    launch(engine, name, {
      clientRequestId: `workflow:${name}`,
      modelSelection: { instanceId: on, model: "gpt-5" },
      workflowRun: {
        environmentId: EnvironmentId.make("environment:laptop"),
        runId: "run-1",
        workflow: "nightly",
        step: name,
      },
    });
  /** The step's own message. */
  const send = (threadId: ThreadId, name: string) =>
    Effect.map(
      call(engine, "yunoo_thread_send", {
        threadId,
        message: "Go on.",
        mode: "queue",
        clientRequestId: `${name}/write/0`,
      }),
      (sent) => assert.equal(sent.isError, false, JSON.stringify(sent.content)),
    );
  /** "Send now" on the message that waits. */
  const moveIn = (threadId: ThreadId) =>
    Effect.gen(function* () {
      const runs = yield* runsOf(threadId);
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "queued-message.promote-to-steer",
        commandId: CommandId.make(`move:${threadId}`),
        threadId,
        queuedRunId: runs.find(({ status }) => status === "queued")!.id,
        targetRunId: runs.find(({ status }) => status === "running")!.id,
      });
    });
  const end = (threadId: ThreadId) =>
    Effect.suspend(() => turnsOf.get(threadId)!.at(-1)!.end("completed"));
  /** The stop, as the engine asks for it with or without the turn it was told of. */
  const stop = (args: Record<string, unknown>) =>
    Effect.map(call(engine, "yunoo_thread_interrupt", args), (result) => {
      assert.equal(result.isError, false, JSON.stringify(result.content));
      return (result.structuredContent as { status: string }).status;
    });
  const ways = (name: string, threadId: ThreadId, runId: RunId) => ({
    "its message": { threadId, ownTurnOnly: { sendRequestId: `${name}/write/0` } },
    "its message and turn": { threadId, runId, ownTurnOnly: { sendRequestId: `${name}/write/0` } },
    "its launch": {
      threadId: `workflow:${name}`,
      launchRequestId: `workflow:${name}`,
      ownTurnOnly: {},
    },
    "its launch and turn": { threadId, runId, ownTurnOnly: {} },
  });

  // How a later message makes the turn at work start again.
  const restarts = [
    { how: "a restart", on: instanceId, type: "restart_active" },
    { how: "a steer that the provider cannot take", on: restartsId, type: "steer_active" },
  ] as const;
  const restarted = restarts.flatMap((restart) =>
    (["its message", "its message and turn", "its launch", "its launch and turn"] as const).map(
      (found) => ({ ...restart, found }),
    ),
  );

  it.effect.each(restarted)("reaches the step's turn after $how by a bot, by $found", (row) =>
    Effect.gen(function* () {
      const name = `bot ${row.type} ${row.found}`;
      const threadId = yield* open(name, row.on);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
      yield* until(
        threadId,
        ["running"],
        write(threadId, "bot", { type: row.type, targetRunId: runId }),
      );
      assert.lengthOf(turnsOf.get(threadId)!, 2);
      const late = ways(name, threadId, runId)[row.found];
      const asked = Effect.map(stop(late), (status) => assert.equal(status, "interrupt_requested"));
      yield* until(threadId, ["interrupted"], asked);
      assert.equal(yield* stop(late), "interrupted");
    }),
  );

  it.effect.each(restarted)("spares the step's turn after $how by a person, by $found", (row) =>
    Effect.gen(function* () {
      const name = `person ${row.type} ${row.found}`;
      const threadId = yield* open(name, row.on);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
      yield* until(
        threadId,
        ["running"],
        write(threadId, "person", { type: row.type, targetRunId: runId }),
      );
      assert.lengthOf(turnsOf.get(threadId)!, 2);
      const late = ways(name, threadId, runId)[row.found];
      assert.equal(yield* stop(late), "not_own_turn");
      // The step closes once that turn has ended.
      yield* until(threadId, ["completed"], end(threadId));
      assert.equal(yield* stop(late), "completed");
    }),
  );

  it.effect.each([
    { found: "its message" },
    { found: "its message and turn" },
    { found: "its launch" },
    { found: "its launch and turn" },
  ] as const)("reaches the step's turn that nobody else wrote in, by $found", ({ found }) =>
    Effect.gen(function* () {
      const name = `alone ${found}`;
      const threadId = yield* open(name, instanceId);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
      // A person's message that only waits behind the turn is not in it.
      yield* until(
        threadId,
        ["running", "queued"],
        write(threadId, "person", { type: "queue_after_active" }),
      );
      const late = ways(name, threadId, runId)[found];
      const asked = Effect.map(stop(late), (status) => assert.equal(status, "interrupt_requested"));
      // It has its turn once the step's is stopped.
      yield* until(threadId, ["interrupted", "running"], asked);
    }),
  );

  it.effect("spares the step's turn that a person joined without a restart", () =>
    Effect.gen(function* () {
      const name = "joined";
      const threadId = yield* open(name, instanceId);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
      yield* until(
        threadId,
        ["running"],
        write(threadId, "person", { type: "steer_active", targetRunId: runId }),
      );
      assert.lengthOf(turnsOf.get(threadId)!, 1);
      for (const late of Object.values(ways(name, threadId, runId))) {
        assert.equal(yield* stop(late), "not_own_turn");
      }
      // An older server asks for no check at the cancel itself.
      assert.equal(yield* stop({ threadId, runId }), "interrupt_requested");
    }),
  );

  // A bot opened that turn, so only who opened it tells it from the step's.
  it.effect.each(restarts)(
    "spares a turn that the step's message was moved into, then $how",
    (row) =>
      Effect.gen(function* () {
        const name = `moved ${row.type}`;
        const threadId = yield* open(name, row.on);
        const holder = yield* until(
          threadId,
          ["running"],
          write(threadId, "bot", { type: "start_immediately" }),
        );
        const waiting = yield* until(threadId, ["running", "queued"], send(threadId, name));
        yield* until(threadId, ["running", "cancelled"], moveIn(threadId));
        const known = ways(name, threadId, holder.id);
        const all = [
          known["its message"],
          known["its message and turn"],
          ways(name, threadId, waiting.id)["its message and turn"],
        ];
        for (const late of all) assert.equal(yield* stop(late), "not_own_turn");
        yield* until(
          threadId,
          ["running", "cancelled"],
          write(threadId, "bot", { type: row.type, targetRunId: holder.id }),
        );
        for (const late of all) assert.equal(yield* stop(late), "not_own_turn");
        yield* until(threadId, ["completed", "cancelled"], end(threadId));
        for (const late of all) assert.equal(yield* stop(late), "completed");
      }),
  );

  it.effect("takes back the step's message that waits, and one that went back in line", () =>
    Effect.gen(function* () {
      const waits = yield* open("waits", instanceId);
      yield* until(waits, ["running"], write(waits, "person", { type: "start_immediately" }));
      const waiting = yield* until(waits, ["running", "queued"], send(waits, "waits"));
      const late = ways("waits", waits, waiting.id);
      assert.equal(yield* stop(late["its message"]), "interrupt_requested");
      assert.equal(yield* stop(late["its message and turn"]), "cancelled");
      assert.equal((yield* runsOf(waits))[0]!.status, "running");
      // One that never reached this machine names no turn.
      assert.equal(yield* stop(ways("unsent", waits, waiting.id)["its message"]), "not_own_turn");

      // The turn it was moved into ends without reading it, so it gets one of its own.
      const back = yield* open("back", instanceId);
      const other = yield* until(
        back,
        ["running"],
        write(back, "person", { type: "start_immediately" }),
      );
      yield* until(back, ["running", "queued"], send(back, "back"));
      yield* moveIn(back);
      yield* until(back, ["completed", "cancelled"], end(back), false);
      const again = ways("back", back, other.id)["its message and turn"];
      assert.equal(yield* stop(again), "not_own_turn");
      yield* until(back, ["completed", "cancelled", "running"], Effect.void);
      const asked = Effect.map(stop(again), (status) =>
        assert.equal(status, "interrupt_requested"),
      );
      yield* until(back, ["completed", "cancelled", "interrupted"], asked);
    }),
  );

  /** A task that the last turn of `parentThreadId` gives to a thread of its own, once that is at work. */
  const delegate = (parentThreadId: ThreadId) =>
    Effect.gen(function* () {
      count += 1;
      const task = `task ${count}`;
      const run = (yield* runsOf(parentThreadId)).at(-1)!;
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make(`delegate:${count}`),
        parentThreadId,
        parentRunId: run.id,
        parentNodeId: run.rootNodeId!,
        task,
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
        createdBy: "agent",
        creationSource: "mcp",
      });
      const { subagents } = yield* (yield* projections).getThreadRecords(parentThreadId, [
        "subagents",
      ]);
      const child = subagents.find(({ prompt }) => prompt === task)!.childThreadId!;
      yield* until(child, ["running"], Effect.void);
      return child;
    });
  const statuses = (threadId: ThreadId) =>
    Effect.map(runsOf(threadId), (runs) => runs.map(({ status }) => status));
  /** The turn that the results of `of`'s tasks open in its thread, once they are due. */
  const wake = (
    threadId: ThreadId,
    of: number,
    expected: ReadonlyArray<OrchestrationV2Run["status"]>,
  ) =>
    Effect.gen(function* () {
      const parent = (yield* runsOf(threadId))[of]!;
      const delivery = parent.delegatedCompletion!.delivery!;
      return yield* until(
        threadId,
        expected,
        (yield* Orchestrator.OrchestratorV2).dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`wake:${threadId}:${delivery.generation}`),
          threadId,
          messageId: delivery.messageId,
          text: "Delegated tasks completed.",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "agent",
          creationSource: "server",
          delegatedCompletion: {
            parentRunId: parent.id,
            generation: delivery.generation,
            taskIds: delivery.taskIds,
          },
        }),
      );
    });
  /** How far the results of the thread's tasks have come, in the order they were given. */
  const deliveries = (threadId: ThreadId) =>
    Effect.map(
      Effect.flatMap(projections, (store) => store.getThreadRecords(threadId, ["subagents"])),
      ({ subagents }) => subagents.map((task) => task.completionDelivery?.state),
    );
  /** What a restart of the server leaves of a turn that it cut. */
  const cut = (threadId: ThreadId, run: OrchestrationV2Run) =>
    Effect.gen(function* () {
      const store = yield* projections;
      const now = yield* DateTime.now;
      const { providerTurns } = yield* store.getThreadRecords(threadId, ["providerTurns"]);
      const turn = providerTurns.find(({ runAttemptId }) => runAttemptId === run.activeAttemptId)!;
      yield* store.apply({
        id: EventId.make(`cut:${turn.id}`),
        type: "provider-turn.updated",
        threadId,
        occurredAt: now,
        payload: { ...turn, status: "cancelled", completedAt: now },
      });
      yield* store.apply({
        id: EventId.make(`cut:${run.id}`),
        type: "run.updated",
        threadId,
        runId: run.id,
        occurredAt: now,
        payload: { ...run, status: "cancelled", completedAt: now },
      });
    });
  /** The turn in which the server takes up `run` again. */
  const takeUp = (threadId: ThreadId, run: OrchestrationV2Run) =>
    write(threadId, "bot", { type: "start_immediately" }, { restartContinuationOfRunId: run.id });
  const owe = (threadId: ThreadId, run: OrchestrationV2Run) =>
    Effect.flatMap(EffectOutbox.EffectOutboxV2, (outbox) =>
      outbox.enqueue([
        {
          id: `effect:restart-continuation:${run.id}`,
          commandId: CommandId.make(`continue:${run.id}`),
          threadId,
          request: { type: "provider-runtime.continue", sourceRunId: run.id },
        },
      ]),
    );

  it.effect("stops all that the step's turn delegated, and nothing that another turn did", () =>
    Effect.gen(function* () {
      const name = "delegates";
      const threadId = yield* open(name, instanceId);
      yield* until(threadId, ["running"], write(threadId, "person", { type: "start_immediately" }));
      const theirs = yield* delegate(threadId);
      yield* until(threadId, ["completed"], end(threadId));
      const { id: runId } = yield* until(threadId, ["completed", "running"], send(threadId, name));
      const child = yield* delegate(threadId);
      const below = yield* delegate(child);

      const late = ways(name, threadId, runId)["its message and turn"];
      const asked = Effect.map(stop(late), (status) => assert.equal(status, "interrupt_requested"));
      yield* until(threadId, ["completed", "interrupted"], asked);
      assert.deepEqual(yield* statuses(child), ["interrupted"]);
      assert.deepEqual(yield* statuses(below), ["interrupted"]);
      assert.deepEqual(yield* statuses(theirs), ["running"]);
      // What stopped wakes nobody.
      assert.deepEqual(yield* statuses(threadId), ["completed", "interrupted"]);
      assert.equal(yield* stop(late), "interrupted");
      assert.deepEqual(yield* statuses(theirs), ["running"]);
    }),
  );

  it.effect("stops what a turn that has ended still has at work", () =>
    Effect.gen(function* () {
      const name = "waits for its tasks";
      const threadId = yield* open(name, instanceId);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
      const first = yield* delegate(threadId);
      const second = yield* delegate(threadId);
      yield* until(threadId, ["completed"], end(threadId));
      // A result wakes the bot, which delegates again.
      yield* until(first, ["completed"], end(first));
      yield* wake(threadId, 0, ["completed", "running"]);
      const third = yield* delegate(threadId);

      const late = ways(name, threadId, runId)["its launch and turn"];
      yield* until(
        threadId,
        ["completed", "interrupted"],
        Effect.map(stop(late), (status) => assert.equal(status, "completed")),
      );
      assert.deepEqual(yield* statuses(second), ["interrupted"]);
      assert.deepEqual(yield* statuses(third), ["interrupted"]);
      assert.deepEqual(yield* statuses(threadId), ["completed", "interrupted"]);
    }),
  );

  it.effect("spares a delegated thread that a person writes in, and says so until they end", () =>
    Effect.gen(function* () {
      const name = "person below";
      const threadId = yield* open(name, instanceId);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
      const child = yield* delegate(threadId);
      const other = yield* delegate(threadId);
      const childRun = (yield* runsOf(child))[0]!.id;
      yield* until(
        child,
        ["running"],
        write(child, "person", { type: "steer_active", targetRunId: childRun }),
      );
      const late = ways(name, threadId, runId)["its launch and turn"];
      const asked = Effect.map(stop(late), (status) => assert.equal(status, "not_own_turn"));
      yield* until(threadId, ["interrupted"], asked);
      assert.deepEqual(yield* statuses(child), ["running"]);
      assert.deepEqual(yield* statuses(other), ["interrupted"]);
      yield* until(child, ["completed"], end(child));
      assert.equal(yield* stop(late), "interrupted");
      assert.deepEqual(yield* statuses(threadId), ["interrupted"]);
    }),
  );

  it.effect("leaves the tasks of a turn that a person wrote in, and says so until they end", () =>
    Effect.gen(function* () {
      const name = "keeps its tasks";
      const threadId = yield* open(name, instanceId);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
      const child = yield* delegate(threadId);
      yield* until(
        threadId,
        ["running"],
        write(threadId, "person", { type: "steer_active", targetRunId: runId }),
      );
      const late = ways(name, threadId, runId)["its launch and turn"];
      assert.equal(yield* stop(late), "not_own_turn");
      assert.deepEqual(yield* statuses(child), ["running"]);
      // Its end does not tell whose task that is.
      yield* until(threadId, ["completed"], end(threadId));
      assert.equal(yield* stop(late), "not_own_turn");
      assert.deepEqual(yield* statuses(child), ["running"]);
      yield* until(child, ["completed"], end(child));
      assert.equal(yield* stop(late), "not_own_turn");
      yield* wake(threadId, 0, ["completed", "running"]);
      yield* until(threadId, ["completed", "completed"], end(threadId));
      assert.equal(yield* stop(late), "completed");
    }),
  );

  it.effect.each([
    { wrote: "in its turn", own: false, due: false },
    { wrote: "in its turn", own: false, due: true },
    { wrote: "in a turn of their own", own: true, due: false },
    { wrote: "in a turn of their own", own: true, due: true },
  ])(
    "spares a delegated thread over a restart, a person having written $wrote, still due: $due",
    ({ own, due }) =>
      Effect.gen(function* () {
        const name = `person below ${own} ${due}`;
        const threadId = yield* open(name, instanceId);
        const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
        const child = yield* delegate(threadId);
        const before = own ? (["completed"] as const) : [];
        const { id: targetRunId } = (yield* runsOf(child))[0]!;
        // Theirs waits for the task's turn, which then ends.
        if (own) {
          yield* until(
            child,
            ["running", "queued"],
            write(child, "person", { type: "queue_after_active" }),
          );
        }
        const theirs = yield* until(
          child,
          [...before, "running"],
          own ? end(child) : write(child, "person", { type: "steer_active", targetRunId }),
        );
        yield* cut(child, theirs);
        if (due) yield* owe(child, theirs);
        else yield* until(child, [...before, "cancelled", "running"], takeUp(child, theirs));

        const late = ways(name, threadId, runId)["its launch and turn"];
        const again = [...before, "cancelled", "running"] as const;
        const asked = Effect.map(stop(late), (status) => assert.equal(status, "not_own_turn"));
        // Listens for the child's turn from before the stop, which can let it start.
        yield* until(child, again, until(threadId, ["interrupted"], asked));
        assert.equal(yield* stop(late), "not_own_turn");
        assert.deepEqual(yield* statuses(child), [...again]);
        yield* until(child, [...before, "cancelled", "completed"], end(child));
        assert.equal(yield* stop(late), "interrupted");
      }),
  );

  it.effect("leaves the tasks that a person's turn below still has at work", () =>
    Effect.gen(function* () {
      const name = "person's tasks below";
      const threadId = yield* open(name, instanceId);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
      const child = yield* delegate(threadId);
      const below = yield* delegate(child);
      const targetRunId = (yield* runsOf(child))[0]!.id;
      yield* until(
        child,
        ["running"],
        write(child, "person", { type: "steer_active", targetRunId }),
      );
      yield* until(child, ["completed"], end(child));
      const late = ways(name, threadId, runId)["its launch and turn"];
      const asked = Effect.map(stop(late), (status) => assert.equal(status, "not_own_turn"));
      yield* until(threadId, ["interrupted"], asked);
      assert.deepEqual(yield* statuses(below), ["running"]);
      assert.notInclude(yield* deliveries(child), "disposed");
    }),
  );

  it.effect.each(restarts)(
    "leaves the tasks that a turn waits for once a person wrote in it by $how",
    (row) =>
      Effect.gen(function* () {
        const name = `person after a result ${row.type}`;
        const threadId = yield* open(name, row.on);
        const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
        const first = yield* delegate(threadId);
        const second = yield* delegate(threadId);
        yield* until(threadId, ["completed"], end(threadId));
        yield* until(first, ["completed"], end(first));
        const woken = yield* wake(threadId, 0, ["completed", "running"]);
        yield* until(
          threadId,
          ["completed", "running"],
          write(threadId, "person", { type: row.type, targetRunId: woken.id }),
        );
        const late = ways(name, threadId, runId)["its launch and turn"];
        const isLeft = Effect.gen(function* () {
          assert.equal(yield* stop(late), "not_own_turn");
          assert.notInclude(yield* deliveries(threadId), "disposed");
        });
        yield* isLeft;
        assert.deepEqual(yield* statuses(second), ["running"]);
        yield* until(threadId, ["completed", "completed"], end(threadId));
        yield* isLeft;
        assert.deepEqual(yield* statuses(second), ["running"]);
        // Its result is still to be given to the bot, then the bot is at work on it.
        yield* until(second, ["completed"], end(second));
        yield* isLeft;
        yield* wake(threadId, 0, ["completed", "completed", "running"]);
        yield* isLeft;
        yield* until(threadId, ["completed", "completed", "completed"], end(threadId));
        assert.equal(yield* stop(late), "completed");
      }),
  );

  it.effect("leaves the tasks from before a restart once a person wrote after it", () =>
    Effect.gen(function* () {
      const name = "person after a restart";
      const threadId = yield* open(name, instanceId);
      const run = yield* until(threadId, ["running"], send(threadId, name));
      const child = yield* delegate(threadId);
      yield* cut(threadId, run);
      const again = yield* until(threadId, ["cancelled", "running"], takeUp(threadId, run));
      yield* until(
        threadId,
        ["cancelled", "running"],
        write(threadId, "person", { type: "steer_active", targetRunId: again.id }),
      );
      const late = ways(name, threadId, run.id)["its launch and turn"];
      assert.equal(yield* stop(late), "not_own_turn");
      yield* until(threadId, ["cancelled", "completed"], end(threadId));
      assert.equal(yield* stop(late), "not_own_turn");
      assert.deepEqual(yield* statuses(child), ["running"]);
      assert.notInclude(yield* deliveries(threadId), "disposed");
    }),
  );

  it.effect.each([
    { result: "a result", read: false },
    { result: "a result, read since,", read: true },
  ])("stops a turn that $result woke and that a restart is still to take up", ({ read }) =>
    Effect.gen(function* () {
      const name = `woken and cut ${read}`;
      const threadId = yield* open(name, instanceId);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
      const child = yield* delegate(threadId);
      yield* until(threadId, ["completed"], end(threadId));
      yield* until(child, ["completed"], end(child));
      const woken = yield* wake(threadId, 0, ["completed", "running"]);
      if (read) {
        const { subagents } = yield* (yield* projections).getThreadRecords(threadId, ["subagents"]);
        yield* (yield* Orchestrator.OrchestratorV2).dispatch({
          type: "delegated_task.completion-delivery.acknowledge",
          commandId: CommandId.make(`read:${name}`),
          parentThreadId: threadId,
          taskId: subagents[0]!.id,
          observedByRunId: woken.id,
        });
      }
      yield* cut(threadId, woken);
      yield* owe(threadId, woken);
      const late = ways(name, threadId, runId)["its launch and turn"];
      yield* stop(late);
      yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
      // Nothing takes it up again.
      assert.deepEqual(yield* statuses(threadId), ["completed", "cancelled"]);
    }),
  );

  it.effect.each([
    { turn: "a turn at work", ended: false },
    { turn: "a turn that has ended", ended: true },
  ])("leaves a task that $turn gave to yet another machine, until it ends", ({ ended }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const name = `third machine ${ended}`;
      const threadId = yield* open(name, instanceId);
      const run = yield* until(threadId, ["running"], send(threadId, name));
      const child = yield* delegate(threadId);
      yield* orchestrator.dispatch({
        type: "delegated_task.remote.request",
        commandId: CommandId.make(`delegate:${name}`),
        parentThreadId: threadId,
        parentRunId: run.id,
        parentNodeId: run.rootNodeId!,
        task: "Do it there.",
        driver: adapter.driver,
        modelSelection: { instanceId, model: "gpt-5" },
        remoteChild: {
          environmentId: EnvironmentId.make("env-third"),
          threadId: ThreadId.make("thread:third"),
          label: "Third",
        },
        completionWake: "always",
      });
      const there = Effect.map(
        Effect.flatMap(projections, (store) => store.getThreadRecords(threadId, ["subagents"])),
        ({ subagents }) => subagents.find(({ remoteChild }) => remoteChild !== undefined)!,
      );
      const late = ways(name, threadId, run.id)["its launch and turn"];
      const after = ended ? "completed" : "interrupted";
      if (ended) yield* until(threadId, [after], end(threadId));
      const asked = Effect.map(stop(late), (status) => assert.equal(status, "not_own_turn"));
      yield* until(threadId, [after], asked);
      assert.deepEqual(yield* statuses(child), ["interrupted"]);
      const task = yield* there;
      assert.equal(task.status, "running");
      assert.isUndefined(task.remoteChild?.stoppedThere);
      yield* orchestrator.dispatch({
        type: "delegated_task.remote.complete",
        commandId: CommandId.make(`complete:${name}`),
        parentThreadId: threadId,
        taskId: task.id,
        status: "completed",
        result: "Done there.",
        stoppedThere: "ran-out",
      });
      const done = yield* there;
      assert.deepEqual([done.status, done.result], ["completed", "Done there."]);
      if (ended) {
        // Its result wakes the bot, in a turn that is still the step's.
        assert.equal(yield* stop(late), "not_own_turn");
        yield* wake(threadId, 0, [after, "running"]);
        yield* until(threadId, [after, "interrupted"], stop(late));
      }
      assert.equal(yield* stop(late), after);
    }),
  );

  it.effect("leaves the tasks of a turn that an older server stops", () =>
    Effect.gen(function* () {
      const threadId = yield* open("older server", instanceId);
      const { id: runId } = yield* until(threadId, ["running"], send(threadId, "older server"));
      const child = yield* delegate(threadId);
      // One from before `ownTurnOnly` gets what it always did.
      const asked = Effect.map(stop({ threadId, runId }), (status) =>
        assert.equal(status, "interrupt_requested"),
      );
      yield* until(threadId, ["interrupted"], asked);
      assert.deepEqual(yield* statuses(child), ["running"]);
    }),
  );

  const byWhom = [
    { by: "bot", answer: "interrupt_requested" },
    { by: "person", answer: "not_own_turn" },
  ] as const;

  it.effect.each(byWhom)(
    "follows the step's turn over a restart of the server, with a $by in it",
    (row) =>
      Effect.gen(function* () {
        const name = `continued ${row.by}`;
        const threadId = yield* open(name, instanceId);
        const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
        const run = yield* until(
          threadId,
          ["running"],
          write(threadId, row.by, { type: "restart_active", targetRunId: runId }),
        );
        yield* cut(threadId, run);
        yield* until(
          threadId,
          ["cancelled", "running"],
          write(
            threadId,
            "bot",
            { type: "start_immediately" },
            { restartContinuationOfRunId: runId },
          ),
        );
        assert.equal(yield* stop(ways(name, threadId, runId)["its message"]), row.answer);
        assert.equal(yield* stop(ways(name, threadId, runId)["its launch and turn"]), row.answer);
      }),
  );

  it.effect.each(byWhom)(
    "finds a turn that a restart is still to take up again, with a $by in it",
    (row) =>
      Effect.gen(function* () {
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const name = `due ${row.by}`;
        const threadId = yield* open(name, instanceId);
        const { id: runId } = yield* until(threadId, ["running"], send(threadId, name));
        const run = yield* until(
          threadId,
          ["running"],
          write(threadId, row.by, { type: "restart_active", targetRunId: runId }),
        );
        yield* cut(threadId, run);
        yield* outbox.enqueue([
          {
            id: `effect:restart-continuation:${runId}`,
            commandId: CommandId.make(`continue:${name}`),
            threadId,
            request: { type: "provider-runtime.continue", sourceRunId: runId },
          },
        ]);
        const late = Object.values(ways(name, threadId, runId));
        if (row.by === "bot") {
          // Nothing takes the turn up again: the restart's work is done, and there is no new one.
          const asked = Effect.map(stop(late[0]!), (status) => assert.equal(status, row.answer));
          yield* until(threadId, ["cancelled"], asked);
          for (const each of late) assert.equal(yield* stop(each), "cancelled");
          return;
        }
        for (const each of late) assert.equal(yield* stop(each), row.answer);
        yield* until(threadId, ["cancelled", "running"], Effect.void);
        for (const each of late) assert.equal(yield* stop(each), row.answer);
      }),
  );

  it.effect.each(restarts)(
    "spares the turn a restart took up again, once a person wrote in it by $how",
    (row) =>
      Effect.gen(function* () {
        const name = `after ${row.type}`;
        const threadId = yield* open(name, row.on);
        const run = yield* until(threadId, ["running"], send(threadId, name));
        yield* cut(threadId, run);
        const again = yield* until(
          threadId,
          ["cancelled", "running"],
          write(
            threadId,
            "bot",
            { type: "start_immediately" },
            { restartContinuationOfRunId: run.id },
          ),
        );
        yield* until(
          threadId,
          ["cancelled", "running"],
          write(threadId, "person", { type: row.type, targetRunId: again.id }),
        );
        const late = Object.values(ways(name, threadId, run.id));
        for (const each of late) assert.equal(yield* stop(each), "not_own_turn");
        yield* until(threadId, ["cancelled", "completed"], end(threadId));
        for (const each of late) assert.equal(yield* stop(each), "completed");
      }),
  );
});
