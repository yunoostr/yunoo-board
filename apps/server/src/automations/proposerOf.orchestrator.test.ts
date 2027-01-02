// The messages the orchestrator itself writes when work comes back to a bot, and whether the bot
// may then prepare a change to an automation. Every other case is in proposerOf.test.ts.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  messageOrigin,
  type OrchestrationV2Command,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2RuntimeRequest,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderTurnId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  THREAD_GIVEN_SUMMARY,
  ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import {
  ProviderAdapterOpenSessionError,
  ProviderAdapterTurnStartError,
} from "@yunoo/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { McpSchema, McpServer } from "effect/ai";

import * as BotChildReports from "../bots/BotChildReports.ts";
import * as BotMail from "../bots/BotMail.ts";
import * as Bots from "../bots/Bots.ts";
import * as BotTask from "../bots/botTask.ts";
import { threadChain, unattended } from "../bots/threadChain.ts";
import * as AssetSigner from "../assets/AssetSigner.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as Inbox from "../inbox/Inbox.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { OWN_MESSAGE } from "../orchestration-v2/ownMessages.ts";
import { limitRecoveryCommand } from "../orchestration-v2/UsageLimitRecoveryWorker.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as RestartContinuation from "../orchestration-v2/RestartContinuation.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../orchestration-v2/testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import { makeProviderFailure } from "@yunoo/provider-core/server/failure";
import { backgroundWorkNotification } from "@yunoo/provider-core/server/notification";
import * as ProviderContinuationRequests from "@yunoo/provider-core/server/ProviderContinuationRequests";
import * as ProviderRuntimeRecoveryService from "../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadQueue from "../orchestration-v2/ThreadQueue.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadSearch from "../orchestration-v2/ThreadSearch.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import * as PeerLinkRequests from "../peer/PeerLinkRequests.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as HandoffTestkit from "../peer/handoff/ThreadHandoff.testkit.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as AutomationProposals from "./AutomationProposals.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
/** What the provider was given, how it ends a turn, and whether it can start one. */
const provider = {
  given: Ref.makeUnsafe<ReadonlyArray<CapturedTurn>>([]),
  end: Deferred.makeUnsafe<void | OrchestrationV2ProviderFailure>(),
  fails: false,
  /** The next turn finds its session gone, and starts again in a new one. */
  lost: false,
  /** Told once the next turn is handed its prompt, which the provider then never takes. */
  silent: undefined as Deferred.Deferred<void> | undefined,
};
const working = makeCapturingCodexAdapter(provider.given, {
  response: "Done.",
  modelSelection,
  holdTurn: Effect.suspend(() => Deferred.await(provider.end)),
});
const adapter: ProviderAdapter.ProviderAdapterV2["Service"] = {
  ...working,
  openSession: (input) =>
    Effect.suspend(() =>
      provider.fails
        ? Effect.fail(
            new ProviderAdapterOpenSessionError({
              driver: working.driver,
              providerSessionId: input.providerSessionId,
              requiresSignIn: true,
            }),
          )
        : working.openSession(input).pipe(
            Effect.map((session) => ({
              ...session,
              ensureThread: (thread: Parameters<typeof session.ensureThread>[0]) =>
                session.ensureThread(thread).pipe(
                  Effect.map((opened) =>
                    thread.forceNewNativeThread === true
                      ? {
                          ...opened,
                          nativeThreadRef: {
                            ...opened.nativeThreadRef,
                            nativeId: `native:new:${(sent += 1)}`,
                          },
                        }
                      : opened,
                  ),
                ),
              startTurn: (turn: ProviderAdapter.ProviderAdapterV2TurnInput) =>
                Effect.suspend(() => {
                  if (provider.silent !== undefined && turn.threadId === main) {
                    return Deferred.succeed(provider.silent, undefined).pipe(
                      Effect.andThen(Effect.never),
                    );
                  }
                  if (!provider.lost) return session.startTurn(turn);
                  provider.lost = false;
                  return Effect.fail(
                    new ProviderAdapterTurnStartError({
                      driver: working.driver,
                      threadId: turn.threadId,
                      providerThreadId: turn.providerThread.id,
                      runId: turn.runId,
                      cause: { _tag: "AcpTransportError" },
                    }),
                  );
                }),
            })),
          ),
    ),
};

const hugo = BotId.make("hugo");
const main = ThreadId.make("bot-main:hugo:1");
const child = ThreadId.make("thread:child");

const layerDatabase = SqlitePersistence.layerMemory;
const layerEngine = ProviderReplayHarness.layerWithRegistry(
  { name: "proposer-of" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { databaseLayer: layerDatabase, runEffectWorker: false, runContinuationWorker: true },
);
/** The tools an agent calls, on the real engine. */
const layerTools = Layer.mergeAll(
  McpHttpServer.layerThreadToolkit,
  McpHttpServer.layerOrchestratorToolkit,
  McpHttpServer.layerAttachmentToolkit,
).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provideMerge(BotMail.layer),
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(Inbox.Inbox)({}),
      Layer.mock(PeerForwarding.PeerForwarding)({}),
      Layer.mock(PeerLinkRequests.PeerLinkRequests)({}),
      Layer.mock(PeerLinks.PeerLinks)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
      Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
      Layer.mock(ThreadQueue.ThreadQueue)({}),
      Layer.mock(ThreadSearch.ThreadSearch)({}),
      Layer.mock(ProjectService.ProjectService)({}),
      Layer.mock(GitVcsDriver.GitVcsDriver)({}),
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      Layer.mock(RemoteDelegation.RemoteDelegation)({}),
      Layer.mock(SecretRequests.SecretRequests)({}),
      HandoffTestkit.layerUnused,
      AssetSigner.layer.pipe(
        Layer.provideMerge(ServerSecretStore.layer),
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-proposer-of-" })),
      ),
      DocumentText.layer,
    ),
  ),
  Layer.provide(Layer.mergeAll(SecureRandom.layerWebCrypto, NodeCrypto.layer, NodeServices.layer)),
);
const layerTest = Layer.mergeAll(
  BotChildReports.layer,
  layerTools,
  ProviderRuntimeRecoveryService.layer.pipe(Layer.provide(IdAllocator.layer)),
).pipe(
  Layer.provideMerge(ThreadManagementService.layer),
  Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(
    Layer.mergeAll(
      layerDatabase,
      ProjectionStore.layer.pipe(
        Layer.provide(NodeCrypto.layerDigest),
        Layer.provide(layerDatabase),
      ),
      layerEngine,
      ProviderContinuationRequests.layer,
      Layer.mock(Bots.Bots)({
        get: (id) =>
          Effect.succeed({
            id,
            name: "Hugo",
            role: "Team lead",
            picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
            projects: [],
            model: null,
            effort: null,
            permissions: "full-access",
            skills: [],
            mergesAlone: false,
            mainThreadId: main,
            createdAt: "2026-12-21T00:00:00.000Z",
            updatedAt: "2026-12-21T00:00:00.000Z",
            instructions: "",
            folder: "/home/user/.yunoo/bots/hugo",
          }),
      }),
    ),
  ),
);

let sent = 0;
type Dispatch = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;
/** Writes to a thread, a minute after what came before: the owner, unless `more` says who. */
const say = (threadId: ThreadId, more: Partial<Dispatch> = {}) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    sent += 1;
    yield* (yield* Orchestrator.OrchestratorV2).dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`say:${sent}`),
      threadId,
      messageId: MessageId.make(`said:${sent}`),
      text: "Work",
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "user",
      creationSource: "web",
      ...more,
    });
  });
const SCHEDULED = { scheduledTaskId: ScheduledTaskId.make("task") };

type Create = Extract<OrchestrationV2Command, { readonly type: "thread.create" }>;
/** Opens a thread of Hugo's, from another when given. */
const open = (threadId: ThreadId, from?: ThreadId, more: Partial<Create> = {}) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    const by =
      from === undefined
        ? { createdBy: "user" as const, creationSource: "web" as const }
        : { createdBy: "agent" as const, creationSource: "mcp" as const };
    yield* (yield* Orchestrator.OrchestratorV2).dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId: ProjectId.make("project:scratch"),
      title: "Work",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      botId: hugo,
      ...(from === undefined ? {} : { spawnedBy: { threadId: from } }),
      ...by,
      ...more,
    });
    if (from !== undefined) yield* say(threadId, { ...by, senderThreadId: from });
  });

const runsOf = (threadId: ThreadId) =>
  Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
    projections.getThreadRecords(threadId, ["runs"]),
  ).pipe(Effect.map(({ runs }) => runs));
const liveRun = (threadId: ThreadId) =>
  runsOf(threadId).pipe(Effect.map((runs) => runs.find((run) => run.status === "starting")!));

const play = (...events: ReadonlyArray<OrchestrationV2DomainEvent>) =>
  Effect.gen(function* () {
    yield* (yield* EventSink.EventSinkV2).write({ events });
    const reactor = yield* BotChildReports.BotChildReports;
    for (const event of events) yield* reactor.handle(event);
  });

/** Ends the turn under way; the next message in line is taken. */
const endTurn = (threadId: ThreadId) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    const run = yield* liveRun(threadId);
    const now = yield* DateTime.now;
    yield* play({
      id: EventId.make(`event:${run.id}:completed`),
      type: "run.updated",
      threadId,
      runId: run.id,
      occurredAt: now,
      payload: { ...run, status: "completed", completedAt: now },
    });
    sent += 1;
    yield* (yield* Orchestrator.OrchestratorV2).dispatch({
      type: "queue.resume",
      commandId: CommandId.make(`resume:${sent}`),
      threadId,
    });
  });

const session = ProviderSessionId.make("session:live");
/** The provider starts the turn under way, which dates what the turn took. */
const startTurn = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const run = yield* liveRun(threadId);
    const now = yield* DateTime.now;
    yield* play({
      id: EventId.make(`event:${run.id}:started`),
      type: "run.updated",
      threadId,
      runId: run.id,
      occurredAt: now,
      payload: { ...run, startedAt: now },
    });
  });

/** The provider takes the prompt of the turn under way, so a restart cannot leave it unsent. */
const acceptTurn = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const run = yield* liveRun(threadId);
    const { id, activeAttemptId, rootNodeId } = run;
    const { providerThreads } = yield* (yield* Orchestrator.OrchestratorV2).getThreadProjection(
      threadId,
    );
    const now = yield* DateTime.now;
    yield* play({
      id: EventId.make(`event:${id}:provider-turn`),
      type: "provider-turn.updated",
      threadId,
      runId: id,
      occurredAt: now,
      payload: {
        id: ProviderTurnId.make(`provider-turn:${id}`),
        providerThreadId: providerThreads[0]!.id,
        nodeId: rootNodeId!,
        runAttemptId: activeAttemptId,
        nativeTurnRef: null,
        ordinal: 1,
        status: "running",
        startedAt: now,
        completedAt: null,
      },
    });
    return run;
  });

/** The turn under way asks the owner a question, and waits for the answer when `live`. */
const ask = (threadId: ThreadId, live = false) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    const run = yield* liveRun(threadId);
    const now = yield* DateTime.now;
    const requestId = RuntimeRequestId.make(`request:${run.id}`);
    const common = { threadId, runId: run.id, occurredAt: now };
    if (live) {
      yield* play({
        id: EventId.make(`event:${session}`),
        type: "provider-session.attached",
        threadId,
        occurredAt: now,
        payload: {
          id: session,
          driver: adapter.driver,
          providerInstanceId: instanceId,
          status: "ready",
          cwd: "/repo",
          model: modelSelection.model,
          capabilities: CodexProviderCapabilitiesV2,
          createdAt: now,
          updatedAt: now,
          lastError: null,
        },
      });
    }
    const request = {
      id: requestId,
      nodeId: run.rootNodeId!,
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input",
      status: "pending",
      responseCapability: live ? { type: "live", providerSessionId: session } : { type: "message" },
      createdAt: now,
      resolvedAt: null,
    } satisfies OrchestrationV2RuntimeRequest;
    yield* play(
      {
        ...common,
        id: EventId.make(`event:${requestId}`),
        type: "runtime-request.updated",
        payload: request,
      },
      {
        ...common,
        id: EventId.make(`event:${requestId}:card`),
        type: "turn-item.updated",
        nodeId: run.rootNodeId!,
        payload: {
          id: TurnItemId.make(`item:${requestId}`),
          threadId,
          runId: run.id,
          nodeId: run.rootNodeId!,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "pending",
          title: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
          requestId,
          type: "user_input_request",
          questions: [{ id: "one", header: "One", question: "Which one?", options: [] }],
        },
      },
    );
    return request;
  });

const may = (threadId: ThreadId) =>
  AutomationProposals.proposerOf(threadId).pipe(
    Effect.as("allowed"),
    Effect.catchTags({
      AutomationProposalError: ({ problem }) =>
        Effect.succeed(problem.includes("in your main chat") ? "denied for good" : "denied"),
    }),
  );
const WAKES = [
  { who: "a person", woken: false, may: "allowed" },
  { who: "a schedule", woken: true, may: "denied" },
];

it.effect.each(WAKES)(
  "a question from a thread $who set to work: $may",
  ({ woken, may: expected }) =>
    Effect.gen(function* () {
      yield* open(main);
      yield* say(main);
      yield* open(child, main);
      if (woken) {
        yield* say(child, SCHEDULED);
        yield* endTurn(child);
      }
      yield* ask(child);
      // The report waits in line: Hugo is still at what the owner asked, and it cannot join it.
      const report = (yield* runsOf(main)).find((run) => run.status === "queued")!;
      assert.strictEqual(yield* may(main), "allowed");
      const refused = yield* (yield* Orchestrator.OrchestratorV2)
        .dispatch({
          type: "queued-message.promote-to-steer",
          commandId: CommandId.make("promote"),
          threadId: main,
          queuedRunId: report.id,
          targetRunId: (yield* liveRun(main)).id,
        })
        .pipe(Effect.flip);
      assert.include(String("cause" in refused ? refused.cause : refused), "cannot be promoted");

      yield* endTurn(main);
      assert.strictEqual((yield* liveRun(main)).id, report.id);
      assert.strictEqual(yield* may(main), expected);
      yield* say(main);
      yield* endTurn(main);
      assert.strictEqual(yield* may(main), "allowed");
    }).pipe(Effect.provide(layerTest)),
);

/** The turn of `main` hands a task to a thread of its own, and is told when that ends. */
const delegate = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const run = (yield* runsOf(main)).find(({ completedAt }) => completedAt === null)!;
  yield* TestClock.adjust("1 minute");
  yield* orchestrator.dispatch({
    type: "delegated_task.request",
    createdBy: "agent",
    creationSource: "mcp",
    commandId: CommandId.make("delegate"),
    parentThreadId: main,
    parentRunId: run.id,
    parentNodeId: run.rootNodeId!,
    task: "Work",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    completionWake: "always",
  });
  const { subagents } = yield* orchestrator.getThreadProjection(main);
  return subagents[0]!.childThreadId!;
});
it.effect.each(WAKES)("the end of a task delegated to a thread $who set to work: $may", (wake) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* open(main);
    yield* say(main);
    const delegated = yield* delegate;
    yield* endTurn(main);
    if (wake.woken) {
      yield* say(delegated, SCHEDULED);
      yield* endTurn(delegated);
    }
    assert.strictEqual(yield* may(main), "allowed");
    const told = yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter(
        (event) =>
          event.type === "message.updated" && event.payload.delegatedCompletion !== undefined,
      ),
      Stream.runHead,
      Effect.forkChild({ startImmediately: true }),
    );
    yield* endTurn(delegated);
    yield* Fiber.join(told);
    // It starts a turn of its own: Hugo was idle.
    assert.isDefined(yield* liveRun(main));
    assert.strictEqual(yield* may(main), wake.may);
    yield* say(main);
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each(WAKES)(
  "a report joined by the end of a second task, delegated to a thread $who set to work: $may",
  (wake) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* open(main);
      yield* say(main);
      const run = yield* liveRun(main);
      for (const task of ["first", "second"]) {
        yield* TestClock.adjust("1 minute");
        yield* orchestrator.dispatch({
          type: "delegated_task.request",
          createdBy: "agent",
          creationSource: "mcp",
          commandId: CommandId.make(task),
          parentThreadId: main,
          parentRunId: run.id,
          parentNodeId: run.rootNodeId!,
          task,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          completionWake: "always",
        });
      }
      const { subagents } = yield* orchestrator.getThreadProjection(main);
      const [first, second] = ["first", "second"].map(
        (task) => subagents.find(({ prompt }) => prompt === task)!.childThreadId!,
      );
      // Hugo is at something else, so the report waits in line.
      yield* endTurn(main);
      yield* say(main);
      const told = (tasks: number) =>
        orchestrator.streamDomainEvents.pipe(
          Stream.filter(
            (event) =>
              event.type === "message.updated" &&
              event.payload.delegatedCompletion?.taskIds.length === tasks,
          ),
          Stream.runHead,
          Effect.forkChild({ startImmediately: true }),
        );
      const one = yield* told(1);
      yield* endTurn(first!);
      yield* Fiber.join(one);
      if (wake.woken) {
        yield* say(second!, SCHEDULED);
        yield* endTurn(second!);
      }
      const both = yield* told(2);
      yield* endTurn(second!);
      yield* Fiber.join(both);
      assert.strictEqual(yield* may(main), "allowed");
      yield* endTurn(main);
      yield* startTurn(main);
      assert.strictEqual(yield* may(main), wake.may);
      yield* say(main);
      yield* endTurn(main);
      assert.strictEqual(yield* may(main), "allowed");
    }).pipe(Effect.provide(layerTest)),
);

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "proposer-of", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "proposer-of", version: "1" },
  },
  getClient: Effect.die("unused"),
});
const LINK = { sessionId: "laptop", label: "Laptop" };
/** Calls a tool as the agent of `from`, or of a linked machine that names no thread. */
const use = (name: string, input: Record<string, unknown>, from: ThreadId | "linked") =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    const server = yield* McpServer.McpServer;
    const result = yield* server.callTool({ name, arguments: input }).pipe(
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("here"),
        requestNamespace: from,
        thread:
          from === "linked"
            ? undefined
            : { threadId: from, providerSessionId: from, providerInstanceId: instanceId },
        client: from === "linked" ? { ...LINK, access: "full-access", linked: true } : undefined,
        capabilities: new Set(["orchestration"] as const),
        issuedAt: 0,
      }),
      Effect.provideService(McpSchema.McpServerClient, mcpClient),
    );
    assert.isFalse(result.isError, JSON.stringify(result.content));
    return result.structuredContent;
  });
const answer = (threadId: ThreadId, requestId: RuntimeRequestId, from: ThreadId | "linked") =>
  use(
    "yunoo_pending_request",
    { action: "respond", threadId, requestId, answers: { one: "This one" } },
    from,
  );
/** Changes the message that waits in a thread, with the tool or, for a person, in the app. */
const edit = (threadId: ThreadId, from: ThreadId | "linked" | "app") =>
  Effect.gen(function* () {
    const { id: runId } = (yield* runsOf(threadId)).find((run) => run.status === "queued")!;
    sent += 1;
    const text = `Edit ${sent}`;
    if (from !== "app") {
      return yield* use(
        "yunoo_queue",
        { action: "edit", threadId, queuedRunId: runId, text },
        from,
      );
    }
    yield* TestClock.adjust("1 minute");
    yield* (yield* Orchestrator.OrchestratorV2).dispatch({
      type: "queued-run.edit",
      commandId: CommandId.make(`edit:${sent}`),
      threadId,
      runId,
      text,
    });
  });
const lastMessage = (threadId: ThreadId) =>
  Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
    projections.getThreadRecords(threadId, ["messages"]),
  ).pipe(Effect.map(({ messages }) => messages.at(-1)!));
const chainOf = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    return yield* threadChain((yield* threads.getThreadShell(threadId))!);
  });
const KINDS = [
  { kind: "a question its turn waits on", live: true },
  { kind: "a question it goes on without", live: false },
];

it.effect.each(
  KINDS.flatMap((kind) => [
    { ...kind, by: "a bot a person set to work", woken: false, linked: false, may: "allowed" },
    { ...kind, by: "a bot a schedule woke", woken: true, linked: false, may: "denied" },
    {
      ...kind,
      by: "a linked machine that names no thread",
      woken: false,
      linked: true,
      may: "denied",
    },
  ]),
)("$kind, answered by $by: $may", ({ live, woken, linked, may: expected }) =>
  Effect.gen(function* () {
    const other = ThreadId.make("thread:other");
    yield* open(main, undefined, linked ? { linkOrigin: LINK } : {});
    yield* say(main);
    yield* open(other);
    yield* say(other, woken ? SCHEDULED : {});
    const request = yield* ask(main, live);
    const before = yield* chainOf(main);
    yield* answer(main, request.id, linked ? "linked" : other);
    // Whoever writes to that bot once it has answered changes nothing here.
    yield* endTurn(other);
    yield* say(other);
    if (live) {
      assert.strictEqual(yield* may(main), expected);
      // A provider sends back its own copy of a question it saw answered.
      const now = yield* DateTime.now;
      yield* play({
        id: EventId.make(`event:${request.id}:settled`),
        type: "runtime-request.updated",
        threadId: main,
        occurredAt: now,
        payload: { ...request, status: "resolved", resolvedAt: now },
      });
    } else {
      // The answer waits in line like any message.
      assert.strictEqual(yield* may(main), "allowed");
      yield* endTurn(main);
    }
    assert.strictEqual(yield* may(main), expected);
    // The rights on apps do not follow an answer.
    assert.deepStrictEqual(yield* chainOf(main), before);
    yield* say(main);
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each([{ answered: "before" }, { answered: "after" }])(
  "a woken bot's answer still counts when it is given $answered the server restarts",
  ({ answered }) =>
    Effect.gen(function* () {
      const recovery = yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService;
      const other = ThreadId.make("thread:other");
      yield* open(main);
      yield* say(main);
      yield* open(other);
      yield* say(other, SCHEDULED);
      const request = yield* ask(main, true);
      if (answered === "before") yield* answer(main, request.id, other);
      yield* TestClock.adjust("1 minute");
      yield* recovery.recover;
      if (answered === "after") {
        assert.strictEqual(yield* may(main), "allowed");
        yield* say(other, SCHEDULED);
        yield* answer(main, request.id, other);
      }
      assert.strictEqual(yield* may(main), "denied");
      yield* say(main);
      if (answered === "after") yield* endTurn(main);
      assert.strictEqual(yield* may(main), "allowed");
    }).pipe(Effect.provide(layerTest)),
);

it.effect.each(KINDS.flatMap((kind) => WAKES.map((wake) => ({ ...kind, ...wake }))))(
  "$kind, answered in the app in a thread $who set to work: $may",
  ({ live, woken, may: expected }) =>
    Effect.gen(function* () {
      yield* open(main);
      yield* say(main, woken ? SCHEDULED : {});
      const request = yield* ask(main, live);
      yield* TestClock.adjust("1 minute");
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make("answer"),
        threadId: main,
        requestId: request.id,
        answers: { one: "This one" },
      });
      assert.strictEqual(yield* may(main), expected);
      if (!live) yield* endTurn(main);
      assert.strictEqual(yield* may(main), expected);
    }).pipe(Effect.provide(layerTest)),
);

it.effect("a watched pull request that changed: denied", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* open(main);
    yield* say(main);
    const key = { host: "github.com", repository: "owner/repo", number: 7 };
    yield* orchestrator.dispatch({
      type: "thread.pull-request.watch",
      commandId: CommandId.make("watch"),
      threadId: main,
      ...key,
      watching: true,
      link: { url: "https://github.com/owner/repo/pull/7", source: "agent" },
    });
    const watch = (yield* orchestrator.getThreadShell(main))!.pullRequests![0]!.watch!;
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), "allowed");
    yield* TestClock.adjust("1 minute");
    yield* orchestrator.dispatch({
      type: "thread.pull-request-watch.sync",
      commandId: CommandId.make("changed"),
      threadId: main,
      ...key,
      startedAt: watch.startedAt,
      watch: { ...watch, wakes: 1 },
      wake: {
        messageId: MessageId.make("changed"),
        text: "Someone commented.",
        notification: { source: { kind: "monitor" }, outcome: "updated", summary: "#7" },
      },
    });
    assert.strictEqual(yield* may(main), "denied");
    yield* say(main);
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a thread a woken bot opened stays refused, its main chat and a new one do not", () =>
  Effect.gen(function* () {
    yield* open(main);
    yield* say(main, SCHEDULED);
    yield* open(child, main);
    yield* endTurn(child);
    yield* say(child);
    assert.strictEqual(yield* may(child), "denied for good");

    // What the refusal tells the owner to do.
    assert.strictEqual(yield* may(main), "denied");
    yield* say(main);
    yield* endTurn(main);
    // The child's report was first in line: Hugo has not read the owner yet.
    assert.strictEqual(yield* may(main), "denied");
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), "allowed");
    const fresh = ThreadId.make("thread:fresh");
    yield* open(fresh);
    yield* say(fresh);
    assert.strictEqual(yield* may(fresh), "allowed");
    assert.strictEqual(yield* may(child), "denied for good");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a message of a woken bot stays refused when a person then writes to that bot", () =>
  Effect.gen(function* () {
    const other = ThreadId.make("thread:other");
    yield* open(main);
    yield* open(other);
    yield* say(other, SCHEDULED);
    yield* say(main, { createdBy: "agent", creationSource: "mcp", senderThreadId: other });
    yield* endTurn(other);
    yield* say(other);
    assert.strictEqual(yield* may(other), "allowed");
    assert.strictEqual(yield* may(main), "denied");
    yield* endTurn(main);
    yield* say(main);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

const asking = ThreadId.make("thread:asking");
const waking = ThreadId.make("thread:waking");
it.effect.each<{
  readonly by: string;
  readonly from: ReadonlyArray<ThreadId | "linked" | "app">;
  readonly may: string;
}>([
  { by: "a person", from: ["app"], may: "allowed" },
  { by: "a bot a person set to work", from: [asking], may: "allowed" },
  { by: "a bot a schedule woke", from: [waking], may: "denied" },
  { by: "a linked machine that names no thread", from: ["linked"], may: "denied" },
  { by: "a woken bot, then a person", from: [waking, "app"], may: "denied" },
  { by: "a woken bot, then one a person set to work", from: [waking, asking], may: "denied" },
])("a person's waiting message, changed by $by: $may", ({ from, may: expected }) =>
  Effect.gen(function* () {
    yield* open(asking);
    yield* say(asking);
    yield* open(waking);
    yield* say(waking, SCHEDULED);
    yield* open(main, undefined, from.includes("linked") ? { linkOrigin: LINK } : {});
    yield* say(main);
    yield* say(main);
    const written = yield* lastMessage(main);
    const before = yield* chainOf(main);
    for (const who of from) yield* edit(main, who);
    // Whoever writes to that bot once it has changed the message changes nothing here.
    yield* endTurn(waking);
    yield* say(waking);
    assert.strictEqual(yield* may(waking), "allowed");
    // Nobody has read it yet.
    assert.strictEqual(yield* may(main), "allowed");
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), expected);
    // It stays the person's on screen, and the rights on apps do not follow a change.
    const { createdBy, creationSource, createdAt, text } = yield* lastMessage(main);
    assert.deepStrictEqual(
      { createdBy, creationSource, createdAt },
      { createdBy: "user", creationSource: "web", createdAt: written.createdAt },
    );
    assert.notStrictEqual(text, written.text);
    assert.deepStrictEqual(yield* chainOf(main), before);
    yield* say(main);
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each([
  { by: "a person", from: "app" as const, may: "allowed" },
  { by: "a bot a person set to work", from: asking, may: "denied" },
  { by: "a bot a schedule woke", from: waking, may: "denied" },
])(
  "in a thread a schedule woke, a person's message changed by $by: $may",
  ({ from, may: expected }) =>
    Effect.gen(function* () {
      yield* open(asking);
      yield* say(asking);
      yield* open(waking);
      yield* say(waking, SCHEDULED);
      yield* open(main);
      yield* say(main, SCHEDULED);
      yield* say(main);
      assert.strictEqual(yield* may(main), "denied");
      yield* edit(main, from);
      yield* endTurn(main);
      assert.strictEqual(yield* may(main), expected);
    }).pipe(Effect.provide(layerTest)),
);

it.effect("a message changed over and over keeps a short trace that forgets no one", () =>
  Effect.gen(function* () {
    yield* open(asking);
    yield* say(asking);
    yield* open(waking);
    yield* say(waking, SCHEDULED);
    yield* open(main);
    yield* say(main);
    yield* say(main);
    for (let index = 0; index < 32; index += 1) yield* edit(main, asking);
    assert.lengthOf((yield* lastMessage(main)).editedFrom ?? [], 32);
    for (let index = 0; index < 3; index += 1) yield* edit(main, waking);
    const { editedFrom } = yield* lastMessage(main);
    assert.lengthOf(editedFrom ?? [], 33);
    assert.isNull(editedFrom?.at(-1)?.threadId);
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), "denied");
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each(WAKES)(
  "a delegated task's question, answered by the bot $who set to work: $may",
  ({ woken, may: expected }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* open(main);
      yield* say(main, woken ? SCHEDULED : {});
      const run = yield* liveRun(main);
      yield* TestClock.adjust("1 minute");
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        createdBy: "agent",
        creationSource: "mcp",
        commandId: CommandId.make("delegate"),
        parentThreadId: main,
        parentRunId: run.id,
        parentNodeId: run.rootNodeId!,
        task: "Work",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "always",
      });
      const { subagents } = yield* orchestrator.getThreadProjection(main);
      const delegated = subagents[0]!.childThreadId!;
      const request = yield* ask(delegated);
      yield* answer(delegated, request.id, main);
      yield* endTurn(delegated);
      assert.strictEqual(
        (yield* lastMessage(delegated)).id,
        MessageId.make(`async-answer:${request.id}`),
      );
      // It is no bot's own thread, so the rule is asked directly.
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const why = yield* unattended(threads, (yield* threads.getThreadShell(delegated))!);
      assert.strictEqual(why === null ? "allowed" : "denied", expected);
      assert.strictEqual(yield* may(main), expected);
    }).pipe(Effect.provide(layerTest)),
);

const copied = Schema.decodeUnknownEffect(Schema.Struct({ targetThreadId: ThreadId }));
it.effect.each<{
  readonly copy: string;
  readonly by: string;
  /** Who works in the copy, first to last; only the first one's turn comes back. */
  readonly work: ReadonlyArray<"person" | "schedule" | "waking">;
  readonly from: ThreadId | "linked" | "app";
  /** Who writes the message that carries the merge. */
  readonly carrier?: "person";
  readonly may: string;
}>([
  { copy: "a person worked in", by: "a person", work: ["person"], from: "app", may: "allowed" },
  {
    copy: "a person worked in",
    by: "a bot a person set to work",
    work: ["person"],
    from: asking,
    may: "allowed",
  },
  {
    copy: "a woken bot worked in",
    by: "that bot",
    work: ["waking"],
    from: waking,
    may: "denied",
  },
  { copy: "a schedule woke", by: "a person", work: ["schedule"], from: "app", may: "denied" },
  {
    copy: "a schedule woke",
    by: "a bot a person set to work",
    work: ["schedule"],
    from: asking,
    may: "denied",
  },
  {
    copy: "a person worked in after a schedule",
    by: "a bot a person set to work",
    work: ["schedule", "person"],
    from: asking,
    may: "denied",
  },
  {
    copy: "a person worked in",
    by: "a bot a schedule woke",
    work: ["person"],
    from: waking,
    may: "denied",
  },
  {
    copy: "a person worked in",
    by: "a linked machine that names no thread",
    work: ["person"],
    from: "linked",
    may: "denied",
  },
  {
    copy: "a schedule woke",
    by: "a person, whose own message carries it",
    work: ["schedule"],
    from: "app",
    carrier: "person",
    may: "allowed",
  },
])("a copy $copy, merged by $by: $may", ({ work, from, carrier, may: expected }) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* open(asking);
    yield* say(asking);
    yield* open(waking);
    yield* say(waking, SCHEDULED);
    yield* open(main, undefined, from === "linked" ? { linkOrigin: LINK } : {});
    yield* say(main);
    const first = (yield* liveRun(main)).id;
    yield* endTurn(main);
    const { targetThreadId: copy } = yield* use(
      "yunoo_thread_transfer",
      { action: "fork", threadId: main, sourcePoint: { type: "run", runId: first } },
      from === "app" ? asking : from,
    ).pipe(Effect.flatMap(copied));
    const runs: Array<RunId> = [];
    for (const who of work) {
      yield* say(
        copy,
        who === "person"
          ? {}
          : who === "schedule"
            ? SCHEDULED
            : { createdBy: "agent", creationSource: "mcp", senderThreadId: waking },
      );
      runs.push((yield* liveRun(copy)).id);
      yield* endTurn(copy);
    }
    const before = yield* chainOf(main);
    const sourcePoint = { type: "run" as const, runId: runs[0]! };
    if (from === "app") {
      yield* TestClock.adjust("1 minute");
      yield* orchestrator.dispatch({
        type: "thread.merge_back",
        commandId: CommandId.make("merge"),
        sourceThreadId: copy,
        targetThreadId: main,
        sourcePoint,
        createdBy: "user",
        creationSource: "web",
      });
    } else {
      yield* use(
        "yunoo_thread_transfer",
        { action: "merge_back", threadId: copy, targetThreadId: main, sourcePoint },
        from,
      );
    }
    // Whoever writes in the copy or to that bot once it is merged changes nothing here.
    yield* say(copy);
    yield* endTurn(waking);
    yield* say(waking);
    assert.strictEqual(yield* may(waking), "allowed");
    // Nobody has read it yet, and the rights on apps do not follow a merge.
    assert.strictEqual(yield* may(main), "allowed");
    assert.deepStrictEqual(yield* chainOf(main), before);
    yield* say(
      main,
      carrier === "person"
        ? {}
        : { createdBy: "agent", creationSource: "mcp", senderThreadId: asking },
    );
    const { contextTransfers } = yield* orchestrator.getThreadProjection(main);
    assert.deepStrictEqual(
      contextTransfers.filter(({ type }) => type === "merge_back").map(({ status }) => status),
      ["consumed"],
    );
    assert.strictEqual(yield* may(main), expected);
    yield* endTurn(main);
    yield* say(main);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

const juno = BotId.make("juno");
const plume = BotId.make("plume");
type Made = "copy" | "copy of an earlier turn" | "copy of a copy" | "side chat" | "delegated task";
/** Makes a thread out of `main`, whose turn `runId` is over, or under way for a delegated task. */
const makeFrom = (made: Made, runId: RunId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* TestClock.adjust("1 minute");
    if (made === "delegated task") {
      const run = (yield* runsOf(main)).find(({ id }) => id === runId)!;
      yield* orchestrator.dispatch({
        type: "delegated_task.request",
        createdBy: "agent",
        creationSource: "mcp",
        commandId: CommandId.make("delegate"),
        parentThreadId: main,
        parentRunId: run.id,
        parentNodeId: run.rootNodeId!,
        task: "Work",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      const { subagents } = yield* orchestrator.getThreadProjection(main);
      return subagents[0]!.childThreadId!;
    }
    const fork = Effect.fnUntraced(function* (
      sourceThreadId: ThreadId,
      targetThreadId: ThreadId,
      from?: RunId,
    ) {
      const last = (yield* runsOf(sourceThreadId)).at(-1)!.id;
      yield* orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make(`fork:${targetThreadId}`),
        sourceThreadId,
        targetThreadId,
        sourcePoint: { type: "run", runId: from ?? last },
        ...(made === "side chat" ? { sideChat: true } : {}),
        createdBy: "user",
        creationSource: "web",
      });
    });
    const copy = ThreadId.make("thread:copy");
    yield* fork(main, copy, made === "copy of an earlier turn" ? runId : undefined);
    if (made !== "copy of a copy") return copy;
    yield* say(copy, SCHEDULED);
    yield* endTurn(copy);
    const second = ThreadId.make("thread:second");
    yield* fork(copy, second);
    return second;
  });
it.effect.each<{
  readonly made: Made;
  /** How Juno, whom Plume asked, had Hugo work in `main`. */
  readonly juno: "wrote" | "opened it";
  /** Who wrote in `main` after her, before the thread was made of it. */
  readonly next?: "person";
  /** Who writes in the thread made of it. */
  readonly writer: "person" | "schedule";
  readonly askers: ReadonlyArray<BotId>;
}>([
  { made: "copy", juno: "wrote", writer: "schedule", askers: [juno, plume] },
  { made: "copy", juno: "wrote", writer: "person", askers: [] },
  { made: "copy", juno: "wrote", next: "person", writer: "schedule", askers: [] },
  { made: "copy", juno: "opened it", writer: "person", askers: [juno, plume] },
  {
    made: "copy of an earlier turn",
    juno: "wrote",
    next: "person",
    writer: "schedule",
    askers: [juno, plume],
  },
  { made: "copy of a copy", juno: "wrote", writer: "schedule", askers: [juno, plume] },
  { made: "side chat", juno: "wrote", writer: "schedule", askers: [juno, plume] },
  { made: "side chat", juno: "wrote", writer: "person", askers: [] },
  { made: "delegated task", juno: "wrote", writer: "schedule", askers: [juno, plume] },
  { made: "delegated task", juno: "opened it", writer: "person", askers: [juno, plume] },
])(
  "the rights on apps of a $made, where a $writer writes, once Juno $juno: $askers",
  ({ made, juno: how, next, writer, askers }) =>
    Effect.gen(function* () {
      const junos = ThreadId.make("thread:juno");
      const plumes = ThreadId.make("thread:plume");
      const asked = (threadId: ThreadId, by: ThreadId) =>
        say(threadId, { createdBy: "agent", creationSource: "mcp", senderThreadId: by });
      yield* open(plumes, undefined, { botId: plume });
      yield* open(junos, plumes, { botId: juno });
      yield* open(main, how === "opened it" ? junos : undefined);
      if (how === "wrote") yield* asked(main, junos);
      const { id: turn } = yield* liveRun(main);
      if (made !== "delegated task") yield* endTurn(main);
      if (next === "person") {
        yield* say(main);
        yield* endTurn(main);
      }
      const thread = yield* makeFrom(made, turn);
      yield* say(thread, writer === "person" ? {} : SCHEDULED);
      const chain = yield* chainOf(thread);
      assert.isFalse(chain.lost);
      const others = () => [...chain.askers].filter((id) => id !== hugo).toSorted();
      assert.deepStrictEqual(others(), askers);

      // What happens in `main` from then on is not in a copy.
      if (made === "delegated task") return;
      yield* next === "person" || writer === "person" ? asked(main, junos) : say(main);
      assert.deepStrictEqual(yield* chainOf(thread), chain);
    }).pipe(Effect.provide(layerTest)),
);

/** The server restarts and ends the turn under way, which nothing sends again. */
const restart = Effect.gen(function* () {
  yield* TestClock.adjust("1 minute");
  yield* (yield* ServerSettings.ServerSettingsService).updateSettings({
    continueThreadsAfterServerUpdate: false,
  });
  yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).recover;
});
/** Cancels the turn under way before it starts. */
const cancelBeforeStart = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const { id } = yield* liveRun(threadId);
    yield* restart;
    // A person's own message goes back in line, any other is cancelled.
    if ((yield* runsOf(threadId)).find((run) => run.id === id)?.status === "queued") {
      sent += 1;
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make(`cancel:${sent}`),
        threadId,
        runId: id,
      });
    }
    const run = (yield* runsOf(threadId)).find((candidate) => candidate.id === id);
    assert.deepInclude(run, { status: "cancelled", startedAt: null });
  });

/** What is said in a copy, and nowhere else. */
const IN_COPY = "Said in the copy";
/** Opens `main`, then a copy of it for each of `workers`, who works there. */
const openCopies = (workers: ReadonlyArray<"person" | "schedule">) =>
  Effect.gen(function* () {
    yield* open(asking);
    yield* say(asking);
    yield* open(main);
    yield* say(main);
    const first = (yield* liveRun(main)).id;
    yield* endTurn(main);
    return yield* Effect.forEach(workers, (who) =>
      Effect.gen(function* () {
        const { targetThreadId: copy } = yield* use(
          "yunoo_thread_transfer",
          { action: "fork", threadId: main, sourcePoint: { type: "run", runId: first } },
          asking,
        ).pipe(Effect.flatMap(copied));
        yield* say(copy, { text: IN_COPY, ...(who === "person" ? {} : SCHEDULED) });
        const { id: runId } = yield* liveRun(copy);
        yield* endTurn(copy);
        return { copy, runId };
      }),
    );
  });
/** The owner merges a copy back into `main`. */
const mergeBack = ({ copy, runId }: { readonly copy: ThreadId; readonly runId: RunId }) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    yield* (yield* Orchestrator.OrchestratorV2).dispatch({
      type: "thread.merge_back",
      commandId: CommandId.make(`merge:${copy}`),
      sourceThreadId: copy,
      targetThreadId: main,
      sourcePoint: { type: "run", runId },
      createdBy: "user",
      creationSource: "web",
    });
  });

const BY = {
  person: {},
  bot: { createdBy: "agent", creationSource: "mcp", senderThreadId: asking },
} satisfies Record<string, Partial<Dispatch>>;
/** The first event that matches, already written or still to come. */
const happens = (matches: (event: OrchestrationV2DomainEvent) => boolean) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.streamDomainEventsFrom(0).pipe(Stream.filter(matches), Stream.runHead),
  );
/** The provider runs a turn of `main`, held open: the text it was given, and the turn. */
const runTurn = (more: Partial<Dispatch>) => runWritten(say(main, more));
/** The same for the turn that `write` asks for. */
const runWritten = <E, R>(write: Effect.Effect<void, E, R>) =>
  Effect.gen(function* () {
    provider.end = Deferred.makeUnsafe();
    yield* write;
    yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
    const running = (yield* runsOf(main)).filter((run) => run.status === "running");
    assert.lengthOf(running, 1);
    const { id: runId, activeAttemptId } = running[0]!;
    // A message can join the turn only once the provider says it runs.
    yield* happens(
      (event) =>
        event.type === "provider-turn.updated" &&
        event.payload.runAttemptId === activeAttemptId &&
        event.payload.status === "running",
    );
    const turns = (yield* Ref.get(provider.given)).filter((turn) => turn.threadId === main);
    return { runId, text: turns.at(-1)!.text };
  });
/** Waits for a turn of `main` to end as `status`. */
const ends = (runId: RunId, status: "completed" | "interrupted" | "failed") =>
  Effect.gen(function* () {
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    yield* worker.drain();
    yield* happens(
      (event) =>
        event.type === "run.updated" &&
        event.payload.id === runId &&
        event.payload.completedAt !== null,
    );
    // What the end leaves to do comes before the next turn.
    yield* worker.drain();
    const ended = (yield* runsOf(main)).find((run) => run.id === runId);
    assert.strictEqual(ended?.status, status);
  });

it.effect.each<{
  readonly what: string;
  /** Who worked in each copy, and who writes the turns cancelled before they start once it is merged. */
  readonly merges: ReadonlyArray<{
    readonly copy: "person" | "schedule";
    readonly cancelled: ReadonlyArray<keyof typeof BY>;
  }>;
  /** Who writes the turns that start, and what the bot may do in each. */
  readonly turns: ReadonlyArray<readonly [by: keyof typeof BY, may: "allowed" | "denied"]>;
}>([
  { what: "no merge", merges: [], turns: [["bot", "allowed"]] },
  {
    what: "a copy a person worked in",
    merges: [{ copy: "person", cancelled: ["bot"] }],
    turns: [["bot", "allowed"]],
  },
  {
    what: "a cancelled turn",
    merges: [{ copy: "schedule", cancelled: ["bot"] }],
    turns: [
      ["bot", "denied"],
      ["bot", "denied"],
      ["person", "allowed"],
      ["bot", "allowed"],
    ],
  },
  {
    what: "a cancelled turn of a person's",
    merges: [{ copy: "schedule", cancelled: ["person"] }],
    turns: [["bot", "denied"]],
  },
  {
    what: "three cancelled turns",
    merges: [{ copy: "schedule", cancelled: ["bot", "person", "bot"] }],
    turns: [["bot", "denied"]],
  },
  {
    what: "two merges, the first from a schedule",
    merges: [
      { copy: "schedule", cancelled: ["bot"] },
      { copy: "person", cancelled: ["bot"] },
    ],
    turns: [["bot", "denied"]],
  },
  {
    what: "two merges, the second from a schedule",
    merges: [
      { copy: "person", cancelled: ["bot"] },
      { copy: "schedule", cancelled: ["bot"] },
    ],
    turns: [["bot", "denied"]],
  },
  {
    what: "a cancelled turn, then a person",
    merges: [{ copy: "schedule", cancelled: ["bot"] }],
    turns: [
      ["person", "allowed"],
      ["bot", "allowed"],
    ],
  },
  {
    what: "no cancelled turn",
    merges: [{ copy: "schedule", cancelled: [] }],
    turns: [
      ["bot", "denied"],
      ["bot", "denied"],
      ["person", "allowed"],
      ["bot", "allowed"],
    ],
  },
  {
    what: "no cancelled turn, and a person first",
    merges: [{ copy: "schedule", cancelled: [] }],
    turns: [
      ["person", "allowed"],
      ["bot", "allowed"],
    ],
  },
])("a merge counts with the first turn that starts: $what", ({ merges, turns }) =>
  Effect.gen(function* () {
    const copies = yield* openCopies(merges.map(({ copy }) => copy));
    for (const [index, { cancelled }] of merges.entries()) {
      yield* mergeBack(copies[index]!);
      for (const by of cancelled) {
        yield* say(main, BY[by]);
        yield* cancelBeforeStart(main);
      }
    }
    // No turn has read them yet.
    assert.strictEqual(yield* may(main), "allowed");
    for (const [index, [by, expected]] of turns.entries()) {
      const { runId, text } = yield* runTurn(BY[by]);
      assert.strictEqual(text.includes(IN_COPY), index === 0 && merges.length > 0);
      assert.strictEqual(yield* may(main), expected);
      yield* Deferred.succeed(provider.end, undefined);
      yield* ends(runId, "completed");
    }
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a merge has counted once its turn starts, also when that turn is cancelled later", () =>
  Effect.gen(function* () {
    const [copy] = yield* openCopies(["schedule"]);
    yield* mergeBack(copy!);
    yield* say(main, BY.bot);
    yield* startTurn(main);
    yield* acceptTurn(main);
    yield* restart;
    const carrier = (yield* runsOf(main)).at(-1)!;
    assert.strictEqual(carrier.status, "cancelled");
    assert.isNotNull(carrier.startedAt);
    assert.strictEqual(yield* may(main), "denied");
    yield* say(main);
    yield* endTurn(main);
    yield* say(main, BY.bot);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a merge stays with its turn while that turn is back in line", () =>
  Effect.gen(function* () {
    const [copy] = yield* openCopies(["schedule"]);
    yield* mergeBack(copy!);
    yield* say(main);
    const { id } = yield* liveRun(main);
    yield* restart;
    assert.strictEqual((yield* runsOf(main)).find((run) => run.id === id)?.status, "queued");
    yield* say(main, BY.bot);
    assert.notStrictEqual((yield* liveRun(main)).id, id);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

type Step =
  /** A turn runs: whether the provider is given the merge, and what the bot may do. */
  | {
      readonly by: keyof typeof BY;
      readonly given: boolean;
      readonly may: "allowed" | "denied";
      readonly text?: string;
      readonly stopped?: boolean;
      readonly inNewSession?: boolean;
    }
  /** The provider cannot start the turn. */
  | { readonly fails: keyof typeof BY }
  /** A person's turn goes back in line, and leaves it during the next turn. */
  | { readonly inLine: "cancelled" | "sent now" };
it.effect.each<{ readonly what: string; readonly steps: ReadonlyArray<Step> }>([
  {
    what: "its turn, then the next ones",
    steps: [
      { by: "bot", given: true, may: "denied" },
      { by: "bot", given: false, may: "denied" },
      { by: "person", given: false, may: "allowed" },
      { by: "bot", given: false, may: "allowed" },
    ],
  },
  {
    what: "a bot's turn while its own is in line",
    steps: [
      { inLine: "cancelled" },
      { by: "bot", given: false, may: "allowed" },
      { by: "bot", given: true, may: "denied" },
    ],
  },
  {
    what: "a person's turn while its own is in line",
    steps: [
      { inLine: "cancelled" },
      { by: "person", given: false, may: "allowed" },
      { by: "bot", given: true, may: "denied" },
    ],
  },
  {
    what: "a message sent now, into the turn before",
    steps: [
      { inLine: "sent now" },
      { by: "bot", given: false, may: "allowed" },
      { by: "bot", given: true, may: "denied" },
    ],
  },
  {
    what: "a person's turn that failed to start",
    steps: [{ fails: "person" }, { by: "bot", given: true, may: "denied" }],
  },
  {
    what: "a bot's turn that failed to start, then a person",
    steps: [
      { fails: "bot" },
      { by: "person", given: true, may: "allowed" },
      { by: "bot", given: false, may: "allowed" },
    ],
  },
  {
    what: "a person's command",
    steps: [
      { by: "person", text: "/status", given: false, may: "allowed" },
      { by: "bot", given: true, may: "denied" },
    ],
  },
  {
    what: "a person's turn that was stopped",
    steps: [
      { by: "person", stopped: true, given: true, may: "allowed" },
      { by: "bot", given: false, may: "allowed" },
    ],
  },
  {
    what: "a bot's turn that was stopped",
    steps: [
      { by: "bot", stopped: true, given: true, may: "denied" },
      { by: "bot", given: false, may: "denied" },
    ],
  },
  {
    what: "a person's turn that was stopped, then a new session",
    steps: [
      { by: "person", stopped: true, given: true, may: "allowed" },
      { by: "bot", inNewSession: true, given: true, may: "denied" },
      { by: "person", given: false, may: "allowed" },
    ],
  },
])("a merge counts in each turn the provider is given it: $what", ({ steps }) =>
  Effect.gen(function* () {
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const { dispatch: send } = yield* Orchestrator.OrchestratorV2;
    const command = Effect.sync(() => CommandId.make(`merge-step:${(sent += 1)}`));
    const [copy] = yield* openCopies(["schedule"]);
    yield* mergeBack(copy!);
    let line: { readonly id: RunId; readonly leaves: "cancelled" | "sent now" } | undefined;
    for (const step of steps) {
      if ("inLine" in step) {
        yield* say(main);
        line = { id: (yield* liveRun(main)).id, leaves: step.inLine };
        yield* restart;
        continue;
      }
      if ("fails" in step) {
        provider.fails = true;
        yield* say(main, BY[step.fails]);
        yield* worker.drain();
        provider.fails = false;
        const failed = (yield* runsOf(main)).at(-1);
        assert.deepInclude(failed, { status: "failed", startedAt: null });
        continue;
      }
      provider.lost = step.inNewSession === true;
      const { runId, text } = yield* runTurn({
        ...BY[step.by],
        ...(step.text === undefined ? {} : { text: step.text }),
      });
      assert.strictEqual(text.includes(IN_COPY), step.given);
      assert.strictEqual(yield* may(main), step.may);
      if (line !== undefined) {
        yield* send(
          line.leaves === "cancelled"
            ? {
                type: "queued-run.cancel",
                commandId: yield* command,
                threadId: main,
                runId: line.id,
              }
            : {
                type: "queued-message.promote-to-steer",
                commandId: yield* command,
                threadId: main,
                queuedRunId: line.id,
                targetRunId: runId,
              },
        );
        line = undefined;
        assert.strictEqual(yield* may(main), step.may);
      }
      if (step.stopped) {
        yield* send({ type: "run.interrupt", commandId: yield* command, threadId: main, runId });
      } else yield* Deferred.succeed(provider.end, undefined);
      yield* ends(runId, step.stopped ? "interrupted" : "completed");
    }
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each([{ stored: "now" }, { stored: "before the turns given it were kept" }])(
  "work a merge set going stays refused once another turn is given it: a merge stored $stored",
  ({ stored }) =>
    Effect.gen(function* () {
      const [copy] = yield* openCopies(["schedule"]);
      yield* mergeBack(copy!);
      const first = yield* runTurn(BY.bot);
      assert.include(first.text, IN_COPY);
      yield* open(child, main);
      assert.strictEqual(yield* may(child), "denied for good");
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "run.interrupt",
        commandId: CommandId.make("stop:first"),
        threadId: main,
        runId: first.runId,
      });
      yield* ends(first.runId, "interrupted");
      if (stored !== "now") {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE orchestration_v2_projection_context_transfers
          SET payload_json = json_remove(payload_json, '$.givenToRunIds') WHERE type = 'merge_back'`;
        assert.strictEqual(yield* may(child), "denied for good");
      }
      provider.lost = true;
      assert.include((yield* runTurn(BY.bot)).text, IN_COPY);
      assert.strictEqual(yield* may(main), "denied");
      assert.strictEqual(yield* may(child), "denied for good");
    }).pipe(Effect.provide(layerTest)),
);

const FILE = {
  type: "file" as const,
  id: "thread-main-file",
  name: "notes.txt",
  mimeType: "text/plain",
  sizeBytes: 4,
};
it.effect.each([
  { by: "a bot a person set to work", from: asking, may: "allowed" },
  { by: "a bot a schedule woke", from: waking, may: "denied" },
  { by: "a linked machine that names no thread", from: "linked" as const, may: "denied" },
])("attachments sent by $by: $may", ({ from, may: expected }) =>
  Effect.gen(function* () {
    yield* open(asking);
    yield* say(asking);
    yield* open(waking);
    yield* say(waking, SCHEDULED);
    yield* open(main, undefined, from === "linked" ? { linkOrigin: LINK } : {});
    yield* say(main, { attachments: [FILE] });
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), "allowed");
    yield* use(
      "yunoo_thread_send_attachments",
      { threadId: main, message: "Work", attachments: [FILE] },
      from,
    );
    assert.strictEqual(yield* may(main), expected);
    yield* endTurn(main);
    yield* say(main);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

/** The starts of the ids Yunoo gives the messages it writes. */
const OWN_IDS = [
  ...Object.values(OWN_MESSAGE),
  BotTask.SKILL_DRAFT_THREAD_PREFIX,
  BotTask.SKILL_TRIAL_THREAD_PREFIX,
  BotTask.AUTOMATION_DRAFT_THREAD_PREFIX,
];
it.effect.each(OWN_IDS.map((start) => ({ start })))(
  "a tool's message whose key starts as $start is not taken for one of Yunoo's",
  ({ start }) =>
    Effect.gen(function* () {
      yield* open(main, undefined, { linkOrigin: LINK });
      yield* say(main);
      yield* endTurn(main);
      yield* use(
        "yunoo_thread_send",
        { threadId: main, message: "Work", clientRequestId: `${start}1` },
        "linked",
      );
      assert.include((yield* lastMessage(main)).id, encodeURIComponent(start));
      assert.strictEqual(yield* may(main), "denied");
      yield* endTurn(main);
      yield* say(main);
      assert.strictEqual(yield* may(main), "allowed");
    }).pipe(Effect.provide(layerTest)),
);

type Needs = Layer.Success<typeof layerTest>;
const messagesOf = (threadId: ThreadId) =>
  Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
    projections.getThreadRecords(threadId, ["messages"], { messageRoles: ["user"] }),
  );
const dispatch = (command: OrchestrationV2Command) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) => orchestrator.dispatch(command));
const SERVER = { createdBy: "agent", creationSource: "server" } as const;
const PERSONS = { createdBy: "user", creationSource: "server" } as const;
const written = (start: string, by: Partial<Dispatch>) => (threadId: ThreadId) =>
  say(threadId, { messageId: MessageId.make(`${start}${threadId}:1`), ...by });
/** Work the provider did in the background ended; its message starts a turn. */
const backgroundEnds = (
  notification: NonNullable<
    ProviderContinuationRequests.ProviderContinuationRequest["notification"]
  >,
  delivery: "adapter_buffered" | "message_text",
) =>
  Effect.fnUntraced(function* (threadId: ThreadId) {
    yield* TestClock.adjust("1 minute");
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const told = yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter((event) => event.type === "run.created"),
      Stream.runHead,
      Effect.forkChild({ startImmediately: true }),
    );
    const { providerThreads } = yield* orchestrator.getThreadProjection(threadId);
    yield* (yield* ProviderContinuationRequests.ProviderContinuationRequests).offer({
      threadId,
      providerThreadId: providerThreads[0]!.id,
      driver: adapter.driver,
      detail: "It ended.",
      delivery,
      notification,
    });
    yield* Fiber.join(told);
  });

/** What Yunoo writes in a thread itself. It is no one's work: it changes nothing to the answer. */
const YUNOO: ReadonlyArray<{
  readonly what: string;
  readonly write: (threadId: ThreadId) => Effect.Effect<void, Error, Needs>;
  /** The turn under way goes on, and is not ended first. */
  readonly during?: true;
  /** It starts no turn. */
  readonly turn?: false;
}> = [
  {
    what: "a restart",
    during: true,
    write: Effect.fnUntraced(function* (threadId) {
      yield* startTurn(threadId);
      const { id } = yield* acceptTurn(threadId);
      yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).recover;
      yield* RestartContinuation.continueRestartedRun({ threadId, sourceRunId: id });
    }),
  },
  { what: "a usage limit that ended", write: written(OWN_MESSAGE.limitResume, SERVER) },
  { what: "a compaction", write: written(OWN_MESSAGE.idleCompaction, SERVER) },
  {
    what: "a command that ended",
    write: backgroundEnds(
      { source: { kind: "command" }, outcome: "completed", summary: "Command finished" },
      "message_text",
    ),
  },
  {
    what: "background work that ended",
    write: backgroundEnds(
      { source: { kind: "background_task" }, outcome: "updated", summary: "It moved on" },
      "adapter_buffered",
    ),
  },
  {
    what: "native subagents that ended",
    write: backgroundEnds(
      { source: { kind: "subagent" }, outcome: "completed", summary: "2 subagents finished" },
      "adapter_buffered",
    ),
  },
  {
    what: "a link card a person answered",
    write: written("message:link-request:", {
      ...SERVER,
      notification: {
        source: { kind: "background_task" },
        outcome: "completed",
        summary: "Linked Laptop",
      },
    }),
  },
  {
    what: "a pull request Yunoo merged",
    write: written(OWN_MESSAGE.merged, { createdBy: "system", creationSource: "server" }),
  },
  {
    what: "mail to another bot that was not delivered",
    write: written(OWN_MESSAGE.mailUndelivered, { createdBy: "system", creationSource: "server" }),
  },
  {
    what: "a person's answer in place of a bot, told to that bot",
    write: written(OWN_MESSAGE.answeredInPlace, SERVER),
  },
  {
    what: "a thread a person gave the bot",
    write: written("message:thread-given:", {
      ...SERVER,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: THREAD_GIVEN_SUMMARY,
      },
    }),
  },
  { what: "a silent bot relaunched", write: written(OWN_MESSAGE.silentRelaunch, SERVER) },
  {
    what: "a person's choice to go on without a silent bot",
    write: written(OWN_MESSAGE.continueWithout, PERSONS),
  },
  { what: "an issue a person gave the bot", write: written(OWN_MESSAGE.issueTask, PERSONS) },
  {
    what: "the owner's decision on bots that write to each other",
    write: written(OWN_MESSAGE.ownerDecision, PERSONS),
  },
  { what: "a skill to write", write: written(BotTask.SKILL_DRAFT_THREAD_PREFIX, PERSONS) },
  { what: "a skill to try", write: written(BotTask.SKILL_TRIAL_THREAD_PREFIX, PERSONS) },
  {
    what: "an automation to prepare",
    write: written(BotTask.AUTOMATION_DRAFT_THREAD_PREFIX, PERSONS),
  },
  {
    what: "a person's answer to a question it went on without",
    during: true,
    write: Effect.fnUntraced(function* (threadId) {
      const { id: requestId } = yield* ask(threadId);
      yield* dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make("answer"),
        threadId,
        requestId,
        answers: { one: "This one" },
      });
      yield* endTurn(threadId);
    }),
  },
  {
    what: "what a person wrote with a refusal",
    during: true,
    write: Effect.fnUntraced(function* (threadId) {
      const request = yield* ask(threadId, true);
      yield* play({
        id: EventId.make(`event:${request.id}:approval`),
        type: "runtime-request.updated",
        threadId,
        occurredAt: yield* DateTime.now,
        payload: {
          ...request,
          kind: "command",
          responseCapability: {
            type: "live",
            providerSessionId: session,
            supportsFeedback: true,
          },
        },
      });
      yield* dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make("refuse"),
        threadId,
        requestId: request.id,
        decision: "decline",
        feedback: "Not this one",
      });
    }),
  },
  {
    what: "its own move to a worktree",
    write: (threadId) =>
      dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("move"),
        threadId,
        branch: "work",
        worktreePath: import.meta.dirname,
        continuation: {
          messageId: MessageId.make(`${OWN_MESSAGE.worktreeContinuation}1`),
          text: "Go on",
        },
      }),
  },
  {
    what: "what a provider tells its own subagent",
    turn: false,
    write: Effect.fnUntraced(function* (threadId) {
      const now = yield* DateTime.now;
      yield* play({
        id: EventId.make("event:prompt"),
        type: "message.updated",
        threadId,
        occurredAt: now,
        payload: {
          createdBy: "agent",
          creationSource: "provider",
          id: MessageId.make("message:provider:codex:native-item:prompt"),
          threadId,
          runId: null,
          nodeId: null,
          role: "user",
          text: "Look into it",
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
        },
      });
    }),
  },
];
it.effect.each(YUNOO.flatMap((message) => WAKES.map((wake) => ({ ...message, ...wake }))))(
  "in a thread $who set to work, $what: $may",
  ({ write, during, woken, may: expected }) =>
    Effect.gen(function* () {
      yield* open(main);
      yield* say(main, woken ? SCHEDULED : {});
      const { messages: before } = yield* messagesOf(main);
      if (during === undefined) yield* endTurn(main);
      yield* write(main);
      const { messages } = yield* messagesOf(main);
      assert.isAbove(messages.length, before.length);
      assert.strictEqual(yield* may(main), expected);
    }).pipe(Effect.provide(layerTest)),
);

/** What can end a turn that Yunoo then goes on with. */
type Cut = "a restart" | "a usage limit";
const cutBy = (cut: Cut, runId: RunId) =>
  Effect.gen(function* () {
    if (cut === "a restart") {
      yield* (yield* ProviderRuntimeRecoveryService.ProviderRuntimeRecoveryService).recover;
      return;
    }
    yield* Deferred.succeed(
      provider.end,
      makeProviderFailure({
        class: "usage_limit",
        message: "Usage limit reached",
        resetAt: DateTime.formatIso(DateTime.add(yield* DateTime.now, { hours: 1 })),
      }),
    );
    yield* ends(runId, "failed");
  });
/** Sends what Yunoo has to send now for a thread at its usage limit. */
const recoverLimit = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const [limited] = yield* (yield* ProjectionStore.ProjectionStoreV2).getLimitRecoveryCandidates({
    now,
    autoResume: true,
    snooze: false,
  });
  const command = limitRecoveryCommand(limited!, true, DateTime.toEpochMillis(now));
  assert.isNotNull(command);
  yield* dispatch(command);
});
const goOnAfter = (cut: Cut, runId: RunId) =>
  Effect.gen(function* () {
    if (cut === "a restart") {
      yield* RestartContinuation.continueRestartedRun({ threadId: main, sourceRunId: runId });
      return;
    }
    yield* recoverLimit;
    yield* TestClock.adjust("1 hour");
    yield* recoverLimit;
  });
/**
 * Who writes turns that are each given a merge, in a new session. A person's turn that comes `next`
 * is in the same one, and is not given it again; a message `added` is a person's, in the turn.
 */
type Reader = "person" | "next" | "added" | "bot" | "Yunoo";
/** Stops the turn before, and has `write` start one: it is given the merge again in a new session. */
const giveAgain = <E, R>(
  before: RunId | undefined,
  write: Effect.Effect<void, E, R>,
  inNewSession = true,
) =>
  Effect.gen(function* () {
    if (before !== undefined) {
      yield* dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(`stop:${before}`),
        threadId: main,
        runId: before,
      });
      yield* ends(before, "interrupted");
      provider.lost = inNewSession;
    }
    const { runId, text } = yield* runWritten(write);
    assert.strictEqual(text.includes(IN_COPY), inNewSession);
    return runId;
  });
/** Has `reader` write, after the turn `before`; the turn then under way. */
const read = (reader: Reader, before: RunId | undefined) =>
  Effect.gen(function* () {
    if (reader === "added") {
      yield* say(main, { dispatchMode: { type: "steer_active", targetRunId: before! } });
      return before!;
    }
    return yield* giveAgain(
      before,
      reader === "Yunoo"
        ? written(`${OWN_MESSAGE.limitResume}${before}`, SERVER)(main)
        : say(main, reader === "bot" ? BY.bot : BY.person),
      reader !== "next",
    );
  });
const RESUMED: ReadonlyArray<{
  readonly turns: ReadonlyArray<Reader>;
  readonly cut: Cut;
  readonly session: "a new" | "the same";
  readonly may: "allowed" | "denied";
}> = [
  ...(["a restart", "a usage limit"] as const).flatMap((cut) => [
    { turns: ["person"] as const, cut, session: "a new" as const, may: "allowed" as const },
    { turns: ["person"] as const, cut, session: "the same" as const, may: "allowed" as const },
    { turns: ["bot"] as const, cut, session: "a new" as const, may: "denied" as const },
    {
      turns: ["person", "added"] as const,
      cut,
      session: "a new" as const,
      may: "allowed" as const,
    },
  ]),
  { turns: ["person", "next"], cut: "a restart", session: "a new", may: "allowed" },
  { turns: ["bot", "added"], cut: "a restart", session: "a new", may: "allowed" },
  { turns: ["bot", "next"], cut: "a restart", session: "a new", may: "allowed" },
];
it.effect.each(RESUMED.map((row) => ({ ...row, who: row.turns.join(", ") })))(
  "a merge given to $who, whose turn goes on after $cut, in $session session: $may",
  ({ turns, cut, session: opened, may: expected }) =>
    Effect.gen(function* () {
      const [copy] = yield* openCopies(["schedule"]);
      yield* mergeBack(copy!);
      let runId: RunId | undefined;
      for (const reader of turns) runId = yield* read(reader, runId);
      assert.strictEqual(yield* may(main), expected);
      yield* cutBy(cut, runId!);
      provider.lost = opened === "a new";
      const { text } = yield* runWritten(goOnAfter(cut, runId!));
      assert.strictEqual(text.includes(IN_COPY), opened === "a new");
      assert.strictEqual(yield* may(main), expected);
    }).pipe(Effect.provide(layerTest)),
);

it.effect("a merge counts in Yunoo's turn when the one before it never started: denied", () =>
  Effect.gen(function* () {
    const [copy] = yield* openCopies(["schedule"]);
    yield* mergeBack(copy!);
    // The provider is handed the prompt and does not take it before the restart.
    provider.silent = Deferred.makeUnsafe();
    yield* say(main);
    const { id } = yield* liveRun(main);
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const sending = yield* worker.drain().pipe(Effect.forkChild({ startImmediately: true }));
    yield* Deferred.await(provider.silent);
    provider.silent = undefined;
    yield* Fiber.interrupt(sending);
    yield* restart;
    yield* dispatch({
      type: "queued-run.cancel",
      commandId: CommandId.make("cancel:unsent"),
      threadId: main,
      runId: id,
    });
    const { runs, contextTransfers } =
      yield* (yield* Orchestrator.OrchestratorV2).getThreadProjection(main);
    assert.deepInclude(
      runs.find((run) => run.id === id),
      { status: "cancelled", startedAt: null },
    );
    assert.deepStrictEqual(
      contextTransfers.find(({ type }) => type === "merge_back")?.givenToRunIds,
      [id],
    );
    yield* read("Yunoo", undefined);
    assert.strictEqual(yield* may(main), "denied");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("the report of a task, given a merge that a person was given first: allowed", () =>
  Effect.gen(function* () {
    const [copy] = yield* openCopies(["schedule"]);
    yield* mergeBack(copy!);
    const { runId } = yield* runTurn({});
    const persons = provider.end;
    const delegated: typeof provider.end = Deferred.makeUnsafe();
    provider.end = delegated;
    yield* delegate;
    yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
    provider.end = persons;
    yield* cutBy("a usage limit", runId);
    provider.lost = true;
    const { text } = yield* runWritten(
      Effect.gen(function* () {
        yield* Deferred.succeed(delegated, undefined);
        yield* happens(
          (event) =>
            event.type === "message.updated" && event.payload.delegatedCompletion !== undefined,
        );
      }),
    );
    assert.include(text, IN_COPY);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

/** What Yunoo writes that starts a turn of its own, which the provider is prompted for. */
const PROMPTED = YUNOO.filter(({ during, turn }) => during === undefined && turn !== false);
it.effect.each(
  PROMPTED.flatMap((message) => [
    { ...message, first: "a person", may: "allowed" },
    { ...message, first: "Yunoo", may: "denied" },
  ]),
)("$what, given a merge that $first was given first: $may", ({ write, first, may: expected }) =>
  Effect.gen(function* () {
    const [copy] = yield* openCopies(["schedule"]);
    yield* mergeBack(copy!);
    yield* giveAgain(
      first === "a person" ? yield* read("person", undefined) : undefined,
      write(main),
    );
    assert.strictEqual(yield* may(main), expected);
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each<{
  readonly ends: ReadonlyArray<"monitor" | "command" | "background_task">;
  readonly may: string;
}>([
  { ends: ["monitor"], may: "denied" },
  { ends: ["command"], may: "allowed" },
  { ends: ["monitor", "command"], may: "denied" },
  { ends: ["command", "background_task"], may: "allowed" },
  { ends: ["command", "command", "monitor"], may: "denied" },
])("in a thread a person set to work, one wake for $ends: $may", ({ ends, may: expected }) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* open(main);
    yield* say(main);
    yield* endTurn(main);
    const notification = backgroundWorkNotification(
      ends.map((kind) => ({ kind, outcome: "completed" as const })),
    )!;
    yield* backgroundEnds(notification, "adapter_buffered")(main);
    assert.strictEqual(yield* may(main), expected);
    // Queued again behind the turn, as after a steer its provider did not take.
    const wake = yield* lastMessage(main);
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("again"),
      threadId: main,
      messageId: wake.id,
      text: wake.text,
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      ...messageOrigin("message", wake),
    });
    yield* endTurn(main);
    assert.deepStrictEqual((yield* lastMessage(main)).notification, notification);
    assert.strictEqual(yield* may(main), expected);
    yield* endTurn(main);
    yield* say(main);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a message of the server that nothing tells apart is refused until a person writes", () =>
  Effect.gen(function* () {
    yield* open(main);
    yield* say(main);
    yield* endTurn(main);
    yield* say(main, SERVER);
    assert.strictEqual(yield* may(main), "denied");
    yield* endTurn(main);
    yield* say(main);
    assert.strictEqual(yield* may(main), "allowed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("two agents that change the same waiting message at once are both kept", () =>
  Effect.gen(function* () {
    yield* open(asking);
    yield* say(asking);
    yield* open(waking);
    yield* say(waking, SCHEDULED);
    yield* open(main);
    yield* say(main);
    yield* say(main);
    yield* Effect.all([edit(main, waking), edit(main, asking)], { concurrency: "unbounded" });
    const { editedFrom } = yield* lastMessage(main);
    assert.sameMembers(editedFrom?.map(({ threadId }) => threadId) ?? [], [waking, asking]);
    yield* endTurn(main);
    assert.strictEqual(yield* may(main), "denied");
  }).pipe(Effect.provide(layerTest)),
);
