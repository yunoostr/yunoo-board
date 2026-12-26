// The messages the orchestrator itself writes when work comes back to a bot, and whether the bot
// may then prepare a change to an automation. Every other case is in proposerOf.test.ts.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  CommandId,
  EventId,
  MessageId,
  type OrchestrationV2Command,
  type OrchestrationV2DomainEvent,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as BotChildReports from "../bots/BotChildReports.ts";
import * as Bots from "../bots/Bots.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as AutomationProposals from "./AutomationProposals.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

const hugo = BotId.make("hugo");
const main = ThreadId.make("bot-main:hugo:1");
const child = ThreadId.make("thread:child");

const layerDatabase = SqlitePersistence.layerMemory;
const layerEngine = ProviderReplayHarness.layerWithRegistry(
  { name: "proposer-of" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { databaseLayer: layerDatabase, runEffectWorker: false, runContinuationWorker: true },
);
const layerTest = BotChildReports.layer.pipe(
  Layer.provideMerge(
    Layer.effect(
      ThreadManagementService.ThreadManagementService,
      Effect.map(Orchestrator.OrchestratorV2, ({ getThreadShell }) =>
        ThreadManagementService.ThreadManagementService.of({
          getThreadShell,
        } as ThreadManagementService.ThreadManagementService["Service"]),
      ),
    ),
  ),
  Layer.provideMerge(
    Layer.mergeAll(
      layerDatabase,
      ProjectionStore.layer.pipe(
        Layer.provide(NodeCrypto.layerDigest),
        Layer.provide(layerDatabase),
      ),
      layerEngine,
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

/** Opens a thread of Hugo's, from another when given. */
const open = (threadId: ThreadId, from?: ThreadId) =>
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

/** The turn under way asks the owner a question. */
const ask = (threadId: ThreadId) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    const run = yield* liveRun(threadId);
    const now = yield* DateTime.now;
    const requestId = RuntimeRequestId.make(`request:${run.id}`);
    const common = { threadId, runId: run.id, occurredAt: now };
    yield* play(
      {
        ...common,
        id: EventId.make(`event:${requestId}`),
        type: "runtime-request.updated",
        payload: {
          id: requestId,
          nodeId: run.rootNodeId!,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: now,
          resolvedAt: null,
        },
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

it.effect.each(WAKES)("the end of a task delegated to a thread $who set to work: $may", (wake) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* open(main);
    yield* say(main);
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
