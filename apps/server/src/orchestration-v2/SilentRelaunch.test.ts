import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  type OrchestrationV2ProviderCapabilities,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
} from "@yunoo/contracts";
import { checkpointWorkspace } from "@yunoo/provider-testing/replayWorkspace";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventStore from "./EventStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import { OWN_MESSAGE } from "./ownMessages.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderRuntimeRecovery from "./ProviderRuntimeRecoveryService.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const projectId = ProjectId.make("project:silent-relaunch");
const silent = ThreadId.make("thread:silent");

/** Providers that restart a turn in place, and those that stop it and queue the message instead. */
const RESTARTS_IN_PLACE = CodexProviderCapabilitiesV2;
const QUEUES_THE_RESTART = {
  ...CodexProviderCapabilitiesV2,
  turns: { ...CodexProviderCapabilitiesV2.turns, supportsSteeringByInterruptRestart: false },
};

/** An agent that starts its turns and never confirms that one stopped. */
const deafAgent = (capabilities: OrchestrationV2ProviderCapabilities, cwd: string) => {
  const started: Array<{ readonly threadId: ThreadId; readonly text: string }> = [];
  const opened: Array<ProviderSessionId> = [];
  const interrupted: Array<ProviderTurnId> = [];
  const closed: Array<ProviderSessionId> = [];
  const adapter = {
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(capabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
    openSession: (input) =>
      Effect.gen(function* () {
        const { providerSessionId } = input;
        opened.push(providerSessionId);
        yield* Effect.addFinalizer(() => Effect.sync(() => closed.push(providerSessionId)));
        const now = yield* DateTime.now;
        const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
        return {
          instanceId,
          driver,
          providerSessionId,
          providerSession: {
            id: providerSessionId,
            driver,
            providerInstanceId: instanceId,
            status: "ready",
            cwd,
            model: modelSelection.model,
            capabilities,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.fromQueue(events),
          ensureThread: ({ threadId }) =>
            Effect.succeed({
              id: ProviderThreadId.make(`provider-thread:${threadId}`),
              driver,
              providerInstanceId: instanceId,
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
              createdAt: now,
              updatedAt: now,
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (turn) =>
            Effect.gen(function* () {
              started.push({ threadId: turn.threadId, text: turn.message.text });
              yield* Queue.offer(events, {
                type: "provider_turn.updated",
                driver,
                providerTurn: {
                  id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                  providerThreadId: turn.providerThread.id,
                  nodeId: turn.rootNodeId,
                  runAttemptId: turn.attemptId,
                  nativeTurnRef: {
                    driver,
                    nativeId: `native:${turn.attemptId}`,
                    strength: "strong",
                  },
                  ordinal: turn.providerTurnOrdinal,
                  status: "running",
                  startedAt: now,
                  completedAt: null,
                },
              });
            }),
          steerTurn: () => Effect.die("unused"),
          interruptTurn: ({ providerThread, providerTurnId }) =>
            Effect.sync(() => interrupted.push(providerTurnId)).pipe(
              Effect.andThen(
                Effect.fail(
                  new ProviderAdapter.ProviderAdapterInterruptTimeoutError({
                    driver,
                    providerThreadId: providerThread.id,
                    providerTurnId,
                    timeoutMs: 10_000,
                  }),
                ),
              ),
            ),
          respondToRuntimeRequest: () => Effect.die("unused"),
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        } satisfies ProviderAdapter.ProviderAdapterV2SessionRuntime;
      }),
  } as ProviderAdapter.ProviderAdapterV2["Service"];
  return { adapter, started, opened, interrupted, closed };
};

const layerFor = (
  adapter: ProviderAdapter.ProviderAdapterV2["Service"],
  settings: Parameters<typeof ServerSettings.layerTest>[0] = {},
) => {
  const layerDatabase = SqlitePersistence.layerMemory;
  return ProviderRuntimeRecovery.layer.pipe(
    Layer.provideMerge(ThreadManagementService.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        layerDatabase,
        ProjectionStore.layer.pipe(
          Layer.provide(NodeCrypto.layerDigest),
          Layer.provide(layerDatabase),
        ),
        EventStore.layer.pipe(Layer.provide(layerDatabase)),
        EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
        IdAllocator.layer,
        ProviderReplayHarness.layerWithRegistry(
          { name: "silent-relaunch" },
          ProviderAdapterRegistry.layerFromAdapters([adapter]),
          { databaseLayer: layerDatabase, runEffectWorker: false },
        ),
      ),
    ),
    Layer.provideMerge(ServerSettings.layerTest(settings)),
    Layer.provideMerge(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
  );
};

const drain = Effect.gen(function* () {
  yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
});

/** Hands out the work, then waits until the store holds this many started turns of the thread. */
const drainUntilStarted = (threadId: ThreadId, turns: number) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* drain;
    yield* orchestrator.streamStoredEventsFrom({ threadId }).pipe(
      Stream.filter(
        ({ event }) => event.type === "provider-turn.updated" && event.payload.status === "running",
      ),
      Stream.take(turns),
      Stream.runDrain,
    );
  });

/** Time for anything left to retry. */
const later = TestClock.adjust("5 minutes").pipe(Effect.andThen(drain));

const work = (threadId: ThreadId, cwd: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId,
      title: threadId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: cwd,
      createdBy: "agent",
      creationSource: "server",
    });
    yield* threads.sendToThread({
      projectId,
      commandId: CommandId.make(`work:${threadId}`),
      threadId,
      messageId: MessageId.make(`work:${threadId}`),
      text: "the work",
      attachments: [],
      mode: "auto",
      createdBy: "agent",
      creationSource: "server",
    });
    yield* drainUntilStarted(threadId, 1);
    assert.deepEqual(yield* statuses(threadId), ["running"]);
  });

const statuses = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    return (yield* orchestrator.getThreadProjection(threadId)).runs.map(({ status }) => status);
  });

const restart = (id: string) =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    yield* threads.sendToThread({
      projectId,
      commandId: CommandId.make(id),
      threadId: silent,
      messageId: MessageId.make(id),
      text: "go on",
      attachments: [],
      mode: "restart",
      createdBy: "agent",
      creationSource: "server",
    });
  });

const RELAUNCH = `${OWN_MESSAGE.silentRelaunch}${silent}:2026-12-29T10:00:00.000Z`;

it.effect.each([
  { how: "restarts a turn in place", capabilities: RESTARTS_IN_PLACE, runs: ["running"] },
  {
    how: "queues the message instead",
    capabilities: QUEUES_THE_RESTART,
    runs: ["interrupted", "running"],
  },
])(
  "a relaunch starts once at an agent that ignores the interruption and $how",
  ({ capabilities, runs }) =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("silent-relaunch");
      const agent = deafAgent(capabilities, cwd);
      yield* Effect.gen(function* () {
        yield* work(silent, cwd);
        yield* restart(RELAUNCH);
        yield* drainUntilStarted(silent, 2);
        yield* later;
        assert.deepEqual(
          agent.started.map(({ text }) => text),
          ["the work", "go on"],
        );
        assert.deepEqual(yield* statuses(silent), runs);
        assert.lengthOf(agent.closed, 1, "the agent that did not answer still runs");
        assert.lengthOf(agent.opened, 2);
      }).pipe(Effect.provide(layerFor(agent.adapter)));
    }),
);

it.effect("a relaunch leaves the process another working task shares", () =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("silent-relaunch-shared");
    const agent = deafAgent(RESTARTS_IN_PLACE, cwd);
    const other = ThreadId.make("thread:other");
    yield* Effect.gen(function* () {
      yield* work(silent, cwd);
      yield* work(other, cwd);
      assert.lengthOf(agent.opened, 1);
      yield* restart(RELAUNCH);
      yield* drainUntilStarted(silent, 2);
      yield* later;
      assert.isEmpty(agent.closed, "the other task lost its agent");
      assert.deepEqual(yield* statuses(other), ["running"]);
      assert.deepEqual(yield* statuses(silent), ["running"]);
      assert.deepEqual(
        agent.started.filter(({ threadId }) => threadId === silent).map(({ text }) => text),
        ["the work", "go on"],
      );
    }).pipe(Effect.provide(layerFor(agent.adapter)));
  }),
);

it.effect("any other restart still waits for the agent to confirm", () =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace("silent-relaunch-other-restart");
    const agent = deafAgent(RESTARTS_IN_PLACE, cwd);
    yield* Effect.gen(function* () {
      yield* work(silent, cwd);
      yield* restart("restart:by-a-person");
      yield* drain;
      assert.lengthOf(agent.started, 1);
      assert.isEmpty(agent.closed);
      assert.deepEqual(yield* statuses(silent), ["starting"]);
    }).pipe(Effect.provide(layerFor(agent.adapter)));
  }),
);

it.effect.each([true, false])(
  "a server that stops in the middle of a relaunch does not start it twice, going on after a restart: %s",
  (continueThreadsAfterServerUpdate) =>
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("silent-relaunch-server-restart");
      const agent = deafAgent(RESTARTS_IN_PLACE, cwd);
      yield* Effect.gen(function* () {
        const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const recovery = yield* ProviderRuntimeRecovery.ProviderRuntimeRecoveryService;
        yield* work(silent, cwd);
        // The relaunch is stored, and the server goes before the worker takes it.
        yield* restart(RELAUNCH);
        yield* sessions.shutdown;
        yield* recovery.recover;
        yield* drain;
        // Sent again, as by a second device: the server knows it.
        yield* restart(RELAUNCH);
        yield* drain;
        yield* later;
        assert.deepEqual(
          agent.started.map(({ text }) => text),
          ["the work"],
        );
        // It ended, so the bot that asked is told: the task is not left at work for good.
        assert.deepEqual(yield* statuses(silent), ["cancelled"]);
      }).pipe(Effect.provide(layerFor(agent.adapter, { continueThreadsAfterServerUpdate })));
    }),
);
