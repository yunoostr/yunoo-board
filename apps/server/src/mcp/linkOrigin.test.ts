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
  type OrchestrationV2Run,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderTurnId,
  RunId,
  type ServerProvider,
  ThreadId,
  type ThreadGroup,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as HandoffTestkit from "../peer/handoff/ThreadHandoff.testkit.ts";
import * as Option from "effect/Option";
import { McpSchema, McpServer } from "effect/ai";

import * as ServerConfig from "../config.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { makeSubagentChildThread } from "@yunoo/provider-core/server/subagentProjection";
import * as ThreadForkService from "../orchestration-v2/ThreadForkService.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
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
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as SpawnGroup from "./spawnGroup.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import * as ThreadSearch from "../orchestration-v2/ThreadSearch.ts";
import * as PeerLinkRequests from "../peer/PeerLinkRequests.ts";
import * as ThreadImportService from "../orchestration-v2/ThreadImportService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as BotMailHandlers from "./toolkits/botMail/handlers.ts";
import { BotMailToolkit } from "./toolkits/botMail/tools.ts";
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
const layerBots = Layer.mock(Bots.Bots)({
  list: Effect.succeed({ bots: team, broken: [] }),
  get: (id) => {
    const found = team.find((candidate) => candidate.id === id);
    return found === undefined ? Effect.fail(new BotNotFoundError({ id })) : Effect.succeed(found);
  },
});
const layerDatabase = SqlitePersistence.layerMemory;
const layerOrchestrator = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer), Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "link-origin" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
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
const layerOrchestration = layerBotsInTurn.pipe(
  Layer.provideMerge(ThreadManagement.layer),
  Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
  Layer.provideMerge(Layer.merge(layerOrchestrator, ServerSettings.layerTest())),
);

/** Launches dispatch the real thread.create, and nothing more: no workspace, no run. */
const layerLaunches = Layer.effect(
  ThreadLaunch.ThreadLaunchService,
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    return ThreadLaunch.ThreadLaunchService.of({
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
).pipe(
  Layer.provide(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(
    Layer.merge(
      BotMail.layer.pipe(Layer.provide(Layer.mock(Inbox.Inbox)({}))),
      Layer.mock(YunooIssues.YunooIssues)({ list: () => Effect.succeed([]) }),
    ),
  ),
  Layer.provide(Layer.merge(layerLaunches, layerBots)),
  Layer.provide(NodeCrypto.layer),
  Layer.provide(
    Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([provider]) }),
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

it.layer(Layer.provideMerge(layerTools, layerOrchestration))("work a link starts", (it) => {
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
      const child = makeSubagentChildThread({
        parentThread: thread,
        childThreadId: ThreadId.make("thread:child"),
        parentNodeId: NodeId.make("node:child"),
        activeProviderThreadId: null,
        providerInstanceId: instanceId,
        modelSelection: { instanceId, model: "gpt-5" },
        title: "Child",
        now: thread.createdAt,
        createdBy: "agent",
        creationSource: "mcp",
      });
      assert.deepEqual(child.linkOrigin, shell?.linkOrigin);
      const fork = yield* ThreadForkService.ThreadForkServiceV2.pipe(
        Effect.flatMap((forks) =>
          forks.plan({
            sourceProjection: { thread },
            sourceRun: { id: RunId.make("run:source"), status: "completed" } as OrchestrationV2Run,
            sourceProviderThread: undefined,
            canonicalSourcePoint: { threadId: launched },
            transferId: ContextTransferId.make("transfer:fork"),
            targetThreadId: ThreadId.make("thread:fork"),
            createdBy: "agent",
            creationSource: "mcp",
            createdAt: thread.createdAt,
          }),
        ),
        Effect.provide(ThreadForkService.layer),
      );
      assert.deepEqual(fork.targetThread.linkOrigin, shell?.linkOrigin);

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

  it.effect("stops late only a turn that is the step's own and that no person wrote in", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const engine = engineOf(trusted);
      const runsOf = (threadId: ThreadId) =>
        Effect.map(projections.getThreadRecords(threadId, ["runs"]), ({ runs }) =>
          runs.toSorted((left, right) => left.ordinal - right.ordinal),
        );
      const write = (threadId: ThreadId, name: string, createdBy: "agent" | "user") =>
        orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`${createdBy}:${name}`),
          threadId,
          messageId: MessageId.make(`message:${createdBy}:${name}`),
          text: "And this too.",
          attachments: [],
          dispatchMode: { type: createdBy === "user" ? "queue_after_active" : "start_immediately" },
          createdBy,
          creationSource: createdBy === "user" ? "web" : "mcp",
        });
      /** A step's thread, at work on the message of its launch. */
      const start = Effect.fnUntraced(function* (name: string) {
        const threadId = yield* launch(engine, name, { clientRequestId: `workflow:${name}` });
        yield* write(threadId, name, "agent");
        // No provider runs here, so its turn is put at work by hand.
        const now = yield* DateTime.now;
        const run = (yield* runsOf(threadId))[0]!;
        const event = { threadId, runId: run.id, occurredAt: now };
        yield* projections.apply({
          ...event,
          id: EventId.make(`event:${name}:run`),
          type: "run.updated",
          payload: { ...run, status: "running", startedAt: now },
        });
        yield* projections.apply({
          ...event,
          id: EventId.make(`event:${name}:turn`),
          type: "provider-turn.updated",
          payload: {
            id: ProviderTurnId.make(`provider-turn:${name}`),
            providerThreadId: run.providerThreadId!,
            nodeId: run.rootNodeId!,
            runAttemptId: run.activeAttemptId!,
            nativeTurnRef: { driver: adapter.driver, nativeId: name, strength: "strong" },
            ordinal: 1,
            status: "running",
            startedAt: now,
            completedAt: null,
          },
        });
        return threadId;
      });
      /** The step's own message, which waits behind the turn at work. */
      const send = (threadId: ThreadId, clientRequestId: string) =>
        call(engine, "yunoo_thread_send", {
          threadId,
          message: "Go on.",
          mode: "queue",
          clientRequestId,
        });
      /** What "Send now" leaves of a waiting message: it is in the turn at work. */
      const moveIn = Effect.fnUntraced(function* (threadId: ThreadId, name: string) {
        const [atWork, waiting] = yield* runsOf(threadId);
        const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
          messageIds: [waiting!.userMessageId],
        });
        const event = { threadId, occurredAt: yield* DateTime.now };
        yield* projections.apply({
          ...event,
          id: EventId.make(`event:${name}:moved`),
          type: "message.updated",
          runId: atWork!.id,
          payload: { ...messages[0]!, runId: atWork!.id },
        });
        yield* projections.apply({
          ...event,
          id: EventId.make(`event:${name}:cancelled`),
          type: "run.updated",
          runId: waiting!.id,
          payload: { ...waiting!, status: "cancelled", queuePosition: null },
        });
      });
      const stop = (args: Record<string, unknown>) =>
        Effect.map(call(engine, "yunoo_thread_interrupt", args), (result) => {
          assert.equal(result.isError, false, JSON.stringify(result.content));
          return (result.structuredContent as { status: string }).status;
        });
      const byLaunch = (name: string) => ({
        threadId: `workflow:${name}`,
        launchRequestId: `workflow:${name}`,
        ownTurnOnly: {},
      });

      // A person's message in the turn of the step's launch, known or not.
      const joined = yield* start("joined");
      yield* write(joined, "joined", "user");
      yield* moveIn(joined, "joined");
      const [own] = yield* runsOf(joined);
      assert.equal(yield* stop(byLaunch("joined")), "not_own_turn");
      const known = { threadId: joined, runId: own!.id };
      assert.equal(yield* stop({ ...known, ownTurnOnly: {} }), "not_own_turn");
      assert.equal((yield* runsOf(joined))[0]!.status, own!.status);
      // At the cancel itself nothing is checked.
      assert.equal(yield* stop(known), "interrupt_requested");

      // A person's message that only waits behind it stays, and the turn is stopped.
      const alone = yield* start("alone");
      yield* write(alone, "alone", "user");
      assert.equal(yield* stop(byLaunch("alone")), "interrupt_requested");

      // The step's message, moved into a turn that it did not open, is not that turn.
      const moved = yield* start("moved");
      assert.equal((yield* send(moved, "run 1/write/0")).isError, false);
      yield* moveIn(moved, "moved");
      const late = { threadId: moved, ownTurnOnly: { sendRequestId: "run 1/write/0" } };
      assert.equal(yield* stop(late), "not_own_turn");
      const [holder] = yield* runsOf(moved);
      assert.equal(yield* stop({ ...late, runId: holder!.id }), "not_own_turn");
      const unsent = { threadId: moved, ownTurnOnly: { sendRequestId: "run 1/write/1" } };
      assert.equal(yield* stop(unsent), "not_own_turn");

      // Its own, waiting for its turn, is taken back.
      const waits = yield* start("waits");
      assert.equal((yield* send(waits, "run 2/write/0")).isError, false);
      const back = { threadId: waits, ownTurnOnly: { sendRequestId: "run 2/write/0" } };
      assert.equal(yield* stop(back), "interrupt_requested");
      assert.equal(yield* stop(back), "cancelled");
      assert.notEqual((yield* runsOf(waits))[0]!.status, "interrupted");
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

      // Off: no offered tool names groups, a direct call finds no tool, and a launch groups nothing.
      const whileOff = yield* offered(agent(false));
      assert.isTrue(whileOff.some((tool) => tool.name === "yunoo_thread_organize"));
      assert.deepEqual(
        whileOff
          .filter((tool) =>
            /group/i.test(JSON.stringify([tool.name, tool.description, tool.inputSchema])),
          )
          .map((tool) => tool.name),
        [],
      );
      const direct = yield* call(agent(false), "yunoo_thread_group", {
        action: "group",
        group: { id: "sneaky", name: "Sneaky" },
      }).pipe(Effect.flip);
      assert.include(String(direct), "not found");
      const offRetry = { clientRequestId: "launched-while-off" };
      const ungrouped = yield* launch(agent(false), "Launched while off", offRetry);
      assert.equal(yield* groupOf(ungrouped), null);
      assert.equal(yield* groupOf(parent), null);
      let commands = 0;
      const setGroup = (
        threadId: ThreadId,
        group: { readonly id: string; readonly name: string } | null,
      ) =>
        orchestrator.dispatch({
          type: "thread.group.set",
          commandId: CommandId.make(`groups-test:${commands++}`),
          threadId,
          group,
        });

      // On: a launch puts the parent and the new thread in one group named after the parent.
      assert.isTrue(
        (yield* offered(agent(true))).some((tool) => tool.name === "yunoo_thread_group"),
      );
      const retry = { clientRequestId: "first-worker" };
      const first = yield* launch(agent(true), "First worker", retry);
      const group = yield* groupOf(parent);
      assert.equal(group?.name, "Ship the importer");
      assert.deepEqual(yield* groupOf(first), group);
      assert.deepEqual(yield* groupOf(yield* launch(agent(true), "Second worker")), group);
      assert.deepEqual((yield* listed(agent(true))).group, group);

      // A retry groups nothing: not a thread launched while off, nor one the user took out.
      assert.equal(yield* launch(agent(true), "Launched while off", offRetry), ungrouped);
      assert.equal(yield* groupOf(ungrouped), null);
      yield* setGroup(first, null);
      assert.equal(yield* launch(agent(true), "First worker", retry), first);
      assert.equal(yield* groupOf(first), null);
      const moved = { id: "moved", name: "Moved" };
      yield* setGroup(parent, moved);
      assert.equal(yield* launch(agent(true), "First worker", retry), first);
      assert.equal(yield* groupOf(first), null);

      // An ungrouped parent joins a new group with its next launch. Earlier ones stay put.
      yield* setGroup(parent, null);
      yield* setGroup(first, group);
      const later = yield* launch(agent(true), "Later worker");
      const fresh = yield* groupOf(parent);
      assert.isNotNull(fresh);
      assert.notEqual(fresh?.id, group?.id);
      assert.deepEqual(yield* groupOf(later), fresh);
      assert.deepEqual(yield* groupOf(first), group);

      // Launches that race from an ungrouped parent share one new group.
      yield* setGroup(parent, null);
      const raced = yield* Effect.all(
        [launch(agent(true), "Racing worker A"), launch(agent(true), "Racing worker B")],
        { concurrency: "unbounded" },
      );
      const shared = yield* groupOf(parent);
      assert.isNotNull(shared);
      assert.notEqual(shared?.id, fresh?.id);
      assert.deepEqual(yield* Effect.forEach(raced, groupOf), [shared, shared]);
      assert.deepEqual(yield* groupOf(later), fresh);

      // A linked launch runs its group step once per launched thread, so its retry changes nothing.
      const threads = yield* ThreadManagement.ThreadManagementService;
      let joins = 0;
      const linked = (join: Effect.Effect<void, string>) =>
        SpawnGroup.groupSpawnedThread(
          agent(true),
          threads,
          parent,
          () => Effect.suspend(() => (joins++, join)),
          "environment:laptop:thread:remote",
        );
      yield* linked(Effect.void);
      yield* linked(Effect.void);
      assert.equal(joins, 1);
      // A machine that cannot group the new thread leaves an ungrouped parent ungrouped.
      yield* setGroup(parent, null);
      yield* SpawnGroup.groupSpawnedThread(
        agent(true),
        threads,
        parent,
        () => Effect.fail("unsupported"),
        "environment:laptop:thread:old-peer",
      );
      assert.equal(yield* groupOf(parent), null);
      // A launch that joins the new group while the refusal is on its way keeps the parent in it.
      const asked = yield* Deferred.make<void>();
      const refusal = yield* Deferred.make<void, string>();
      const refused = yield* SpawnGroup.groupSpawnedThread(
        agent(true),
        threads,
        parent,
        () => Deferred.succeed(asked, undefined).pipe(Effect.andThen(Deferred.await(refusal))),
        "environment:laptop:thread:slow-peer",
      ).pipe(Effect.forkChild);
      yield* Deferred.await(asked);
      const beside = yield* launch(agent(true), "Worker beside a refusal");
      yield* Deferred.fail(refusal, "unsupported");
      yield* Fiber.join(refused);
      assert.isNotNull(yield* groupOf(parent));
      assert.deepEqual(yield* groupOf(beside), yield* groupOf(parent));
      // So does a linked launch whose claim is still on its way when the refusal lands.
      yield* setGroup(parent, null);
      const askedAgain = yield* Deferred.make<void>();
      const refusalAgain = yield* Deferred.make<void, string>();
      const claimed = yield* Deferred.make<void>();
      const replied = yield* Deferred.make<void>();
      const slowToReply: typeof threads = {
        ...threads,
        dispatch: (command) =>
          threads
            .dispatch(command)
            .pipe(
              Effect.tap(() =>
                command.commandId.endsWith("late-claim")
                  ? Deferred.succeed(claimed, undefined).pipe(
                      Effect.andThen(Deferred.await(replied)),
                    )
                  : Effect.void,
              ),
            ),
      };
      const refusedAgain = yield* SpawnGroup.groupSpawnedThread(
        agent(true),
        threads,
        parent,
        () =>
          Deferred.succeed(askedAgain, undefined).pipe(
            Effect.andThen(Deferred.await(refusalAgain)),
          ),
        "environment:laptop:thread:slow-peer-again",
      ).pipe(Effect.forkChild);
      yield* Deferred.await(askedAgain);
      let joinedGroup: ThreadGroup | undefined;
      const lateClaim = yield* SpawnGroup.groupSpawnedThread(
        agent(true),
        slowToReply,
        parent,
        (group) => Effect.sync(() => void (joinedGroup = group)),
        "environment:laptop:thread:late-claim",
      ).pipe(Effect.forkChild);
      yield* Deferred.await(claimed);
      yield* Deferred.fail(refusalAgain, "unsupported");
      yield* Fiber.join(refusedAgain);
      yield* Deferred.succeed(replied, undefined);
      yield* Fiber.join(lateClaim);
      assert.isDefined(joinedGroup);
      assert.deepEqual(yield* groupOf(parent), joinedGroup);
      yield* setGroup(parent, shared);

      // Off again: the threads keep their group, and no result shows it.
      assert.isFalse("group" in (yield* listed(agent(false))));
      assert.deepEqual(yield* groupOf(parent), shared);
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
