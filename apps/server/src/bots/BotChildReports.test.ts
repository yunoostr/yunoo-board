import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  BotId,
  CommandId,
  EventId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { limitRecoveryCommand } from "../orchestration-v2/UsageLimitRecoveryWorker.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as BotChildReports from "./BotChildReports.ts";
import * as Bots from "./Bots.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for reports"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

const hugo = BotId.make("hugo");
const main = ThreadId.make("bot-main:hugo:1");
const project = ProjectId.make("project:scratch");

const forgotten: Array<ThreadId> = [];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = BotChildReports.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      layerDatabase,
      ProjectionStore.layer.pipe(
        Layer.provide(NodeCrypto.layerDigest),
        Layer.provide(layerDatabase),
      ),
      ProviderReplayHarness.layerWithRegistry(
        { name: "bot-child-reports" },
        ProviderAdapterRegistry.layerFromAdapters([adapter]),
        { databaseLayer: layerDatabase, runEffectWorker: false },
      ),
      Layer.mock(Bots.Bots)({
        forgetSkillsGiven: (threadId) => Effect.sync(() => void forgotten.push(threadId)),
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

const createThread = (
  threadId: ThreadId,
  title: string,
  spawnedBy: ThreadId | undefined,
  prompt: string,
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId: project,
      title,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      botId: hugo,
      ...(spawnedBy === undefined ? {} : { spawnedBy: { threadId: spawnedBy } }),
      createdBy: spawnedBy === undefined ? "user" : "agent",
      creationSource: spawnedBy === undefined ? "server" : "mcp",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`start:${threadId}`),
      threadId,
      messageId: MessageId.make(`message:${threadId}`),
      text: prompt,
      ...(spawnedBy === undefined ? {} : { senderThreadId: spawnedBy }),
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: spawnedBy === undefined ? "user" : "agent",
      creationSource: spawnedBy === undefined ? "web" : "mcp",
    });
    return (yield* projections.getThreadRecords(threadId, ["runs"])).runs[0]!;
  });

const runEnded = (run: OrchestrationV2Run, status: "completed" | "failed" | "interrupted") =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    return {
      id: EventId.make(`event:${run.id}:${status}`),
      type: "run.updated",
      threadId: run.threadId,
      runId: run.id,
      occurredAt: now,
      payload: { ...run, status, completedAt: now },
    } satisfies OrchestrationV2DomainEvent;
  });

/** A pending question in `run`, or an approval for a command, then its card. */
const asked = (
  run: OrchestrationV2Run,
  requestId: RuntimeRequestId,
  kind: "user_input" | "command" = "user_input",
) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const question = {
      id: EventId.make(`event:${requestId}`),
      type: "runtime-request.updated",
      threadId: run.threadId,
      runId: run.id,
      occurredAt: now,
      payload: {
        id: requestId,
        nodeId: run.rootNodeId!,
        providerTurnId: null,
        nativeRequestRef: null,
        kind,
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: now,
        resolvedAt: null,
      },
    } satisfies OrchestrationV2DomainEvent;
    const card = {
      id: EventId.make(`event:${requestId}:card`),
      type: "turn-item.updated",
      threadId: run.threadId,
      runId: run.id,
      nodeId: run.rootNodeId!,
      occurredAt: now,
      payload: {
        id: TurnItemId.make(`item:${requestId}`),
        threadId: run.threadId,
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
        ...(kind === "command"
          ? {
              type: "approval_request" as const,
              requestKind: "command" as const,
              prompt: "rm -rf dist",
              reason: "Clean the old build",
            }
          : {
              type: "user_input_request" as const,
              questions: [
                {
                  id: "step",
                  header: "Step",
                  question: "Page Up and Page Down: 10 years or 1?",
                  options: [],
                },
              ],
            }),
      },
    } satisfies OrchestrationV2DomainEvent;
    return [question, card] as const;
  });

/** Writes `events` and hands them to the reactor, as the event stream would. */
const play = (...events: ReadonlyArray<OrchestrationV2DomainEvent>) =>
  Effect.gen(function* () {
    yield* (yield* EventSink.EventSinkV2).write({ events });
    const reactor = yield* BotChildReports.BotChildReports;
    for (const event of events) yield* reactor.handle(event);
  });

/** A message to `threadId`, from the main chat or, without `from`, from the user. */
const send = (threadId: ThreadId, text: string, from?: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`send:${threadId}:${text}`),
      threadId,
      messageId: MessageId.make(`message:${threadId}:${text}`),
      text,
      ...(from === undefined ? {} : { senderThreadId: from }),
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: from === undefined ? "user" : "agent",
      creationSource: from === undefined ? "web" : "mcp",
    });
  });

const reports = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  return (yield* projections.getThreadRecords(main, ["messages"])).messages.filter(
    (message) => message.notification !== undefined,
  );
});

it.effect("reports a question and a finish from the main chat's threads, and wakes the bot", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const eventSink = yield* EventSink.EventSinkV2;
    const reactor = yield* BotChildReports.BotChildReports;
    const mainRun = yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const clamp = ThreadId.make("thread:clamp");
    const keyboard = ThreadId.make("thread:keyboard");
    const clampRun = yield* createThread(clamp, "Clamp the year tab", main, "Clamp the years");
    const keyboardRun = yield* createThread(keyboard, "Keyboard in the year tab", main, "Keys");
    // A thread Hugo opened from another of his threads does not report to his main chat.
    const elsewhere = yield* createThread(
      ThreadId.make("thread:elsewhere"),
      "Elsewhere",
      clamp,
      "Other work",
    );

    // Keyboard asks a question.
    const requestId = RuntimeRequestId.make("request:keyboard");
    const [question, card] = yield* asked(keyboardRun, requestId);
    // The request comes before its card: the report waits for the card, to show the question.
    yield* eventSink.write({ events: [question] });
    yield* reactor.handle(question);
    assert.lengthOf(yield* reports, 0);
    yield* eventSink.write({ events: [card] });
    yield* reactor.handle(card);
    yield* reactor.handle(question);

    // Clamp finishes.
    const finished = yield* runEnded(clampRun, "completed");
    yield* eventSink.write({ events: [finished] });
    yield* reactor.handle(finished);
    yield* reactor.handle(yield* runEnded(elsewhere, "completed"));
    // The main chat's own run is not a report.
    yield* reactor.handle(yield* runEnded(mainRun, "completed"));

    const notices = yield* reports;
    const byThread = (childThreadId: ThreadId) =>
      notices.find(
        (message) =>
          message.notification?.source.kind === "subagent" &&
          message.notification.source.childThreadId === childThreadId,
      );
    assert.lengthOf(notices, 2);
    assert.deepEqual(byThread(keyboard)?.notification, {
      source: { kind: "subagent", childThreadId: keyboard },
      outcome: "updated",
      summary: '"Keyboard in the year tab" is waiting for the user',
      detail: "Page Up and Page Down: 10 years or 1?",
    });
    assert.deepEqual(byThread(clamp)?.notification, {
      source: { kind: "subagent", childThreadId: clamp },
      outcome: "completed",
      summary: '"Clamp the year tab" finished',
    });
    assert.include(byThread(keyboard)?.text, `requestId ${requestId}`);
    assert.include(byThread(clamp)?.text, `threadId ${clamp}`);
    // Each report wakes Hugo: a run of his main chat starts on it once his own run ends.
    const runs = (yield* projections.getThreadRecords(main, ["runs"])).runs;
    for (const notice of notices) {
      assert.isTrue(runs.some((run) => run.userMessageId === notice.id));
    }
  }).pipe(Effect.provide(layerTest)),
);

it.effect("reports a failure, and nothing for a thread the user stopped", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const reactor = yield* BotChildReports.BotChildReports;
    yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const broken = ThreadId.make("thread:broken");
    const stopped = ThreadId.make("thread:stopped");
    const brokenRun = yield* createThread(broken, "Broken", main, "Fail");
    yield* createThread(stopped, "Stopped", main, "Run long");

    // Stop, as the main chat's Stop button sends it.
    const stop = yield* orchestrator.dispatch({
      type: "thread.stop",
      commandId: CommandId.make("stop:stopped"),
      threadId: stopped,
    });
    const stoppedRun = (yield* projections.getThreadRecords(stopped, ["runs"])).runs[0]!;
    assert.include(["interrupted", "cancelled"], stoppedRun.status);
    for (const { event } of stop.storedEvents) yield* reactor.handle(event);

    yield* play(yield* runEnded(brokenRun, "failed"));
    assert.deepEqual(
      (yield* reports).map((message) => message.notification),
      [
        {
          source: { kind: "subagent", childThreadId: broken },
          outcome: "failed",
          summary: '"Broken" failed',
        },
      ],
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("reports no finish while the thread has work left, and nothing to an archived chat", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const busy = ThreadId.make("thread:busy");
    const busyRun = yield* createThread(busy, "Busy", main, "First part");
    // A second message waits behind the first turn: the thread has not finished.
    yield* send(busy, "Second part", main);
    assert.isTrue(
      (yield* projections.getThreadRecords(busy, ["runs"])).runs.some(
        (run) => run.status === "queued",
      ),
    );
    yield* play(yield* runEnded(busyRun, "completed"));
    assert.lengthOf(yield* reports, 0);

    const late = ThreadId.make("thread:late");
    const lateRun = yield* createThread(late, "Late", main, "Work");
    yield* orchestrator.dispatch({
      type: "thread.archive",
      commandId: CommandId.make("archive:main"),
      threadId: main,
    });
    yield* play(...(yield* asked(lateRun, RuntimeRequestId.make("request:late"))));
    yield* play(yield* runEnded(lateRun, "completed"));
    assert.lengthOf(yield* reports, 0);
    assert.lengthOf(
      (yield* projections.getThreadRecords(main, ["runs"])).runs.filter(
        (run) => run.status === "queued",
      ),
      0,
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("lets go of what a deleted thread was given", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const reactor = yield* BotChildReports.BotChildReports;
    const done = ThreadId.make("thread:done");
    yield* createThread(done, "Done", undefined, "Work");
    const deletion = yield* orchestrator.dispatch({
      type: "thread.delete",
      commandId: CommandId.make("delete:done"),
      threadId: done,
    });
    forgotten.length = 0;
    for (const stored of deletion.storedEvents) yield* reactor.handle(stored.event);
    assert.deepStrictEqual(forgotten, [done]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a turn the user leads in the thread wakes no one, but its question still does", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const worker = ThreadId.make("thread:worker");
    const first = yield* createThread(worker, "Worker", main, "Work");
    yield* play(yield* runEnded(first, "completed"));
    assert.lengthOf(yield* reports, 1);

    // The user opens the thread and leads a turn there.
    yield* send(worker, "Also rename the tab");
    const userRun = (yield* projections.getThreadRecords(worker, ["runs"])).runs.at(-1)!;
    const [question, card] = yield* asked(userRun, RuntimeRequestId.make("request:worker"));
    yield* play(question, card);
    yield* play({
      ...question,
      id: EventId.make("event:worker-answered"),
      payload: { ...question.payload, status: "resolved", resolvedAt: yield* DateTime.now },
    });
    yield* play(yield* runEnded(userRun, "completed"));
    yield* play(yield* runEnded(userRun, "failed"));
    assert.deepEqual((yield* reports).map((message) => message.notification?.outcome).toSorted(), [
      "completed",
      "updated",
    ]);

    // The main chat writes to it again: its turn reports.
    yield* send(worker, "Now the tests", main);
    const botRun = (yield* projections.getThreadRecords(worker, ["runs"])).runs.at(-1)!;
    yield* play(yield* runEnded(botRun, "completed"));
    assert.lengthOf(yield* reports, 3);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("cancels a queued waiting report once its question is answered", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const mainRun = yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const asking = ThreadId.make("thread:asking");
    const askingRun = yield* createThread(asking, "Asking", main, "Work");
    const requestId = RuntimeRequestId.make("request:asking");
    const [question, card] = yield* asked(askingRun, requestId);
    yield* play(question, card);
    const report = (yield* reports)[0]!;
    const queued = () =>
      projections
        .getThreadRecords(main, ["runs"])
        .pipe(Effect.map(({ runs }) => runs.find((run) => run.userMessageId === report.id)));
    // Hugo is still at work, so the report waits in line.
    assert.equal((yield* queued())?.status, "queued");

    const now = yield* DateTime.now;
    yield* play({
      ...question,
      id: EventId.make("event:asking-answered"),
      payload: { ...question.payload, status: "resolved", resolvedAt: now },
    });
    yield* orchestrator.dispatch({
      type: "run.interrupt",
      commandId: CommandId.make("interrupt:main"),
      threadId: main,
      runId: mainRun.id,
    });
    // Hugo's turn ends; the queue moves on, as the run-end reaction starts it.
    yield* orchestrator.dispatch({
      type: "queue.resume",
      commandId: CommandId.make("resume:main"),
      threadId: main,
    });
    assert.equal((yield* queued())?.status, "cancelled");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("reports the finish once the user answers its question in the thread", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const keys = ThreadId.make("thread:keys");
    const first = yield* createThread(keys, "Keys", main, "Wire the keys");
    const requestId = RuntimeRequestId.make("request:keys");
    yield* play(...(yield* asked(first, requestId)));
    // The turn ends on its question, which reports; no finish yet.
    yield* play(yield* runEnded(first, "completed"));
    // Answered from the thread or the inbox (or by the bot with yunoo_pending_request): the answer
    // reaches the thread as a message from the user.
    yield* orchestrator.dispatch({
      type: "runtime-request.respond",
      commandId: CommandId.make("respond:keys"),
      threadId: keys,
      requestId,
      answers: { step: "10 years" },
    });
    const runs = (yield* projections.getThreadRecords(keys, ["runs"])).runs;
    assert.lengthOf(runs, 2);
    yield* play(yield* runEnded(runs[1]!, "completed"));
    assert.deepEqual((yield* reports).map((message) => message.notification?.outcome).toSorted(), [
      "completed",
      "updated",
    ]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a message the user queues during the first turn delays the finish, not loses it", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const tab = ThreadId.make("thread:tab");
    const first = yield* createThread(tab, "Tab", main, "Clamp the years");
    yield* send(tab, "Also check 9999");
    yield* play(yield* runEnded(first, "completed"));
    assert.lengthOf(yield* reports, 0);
    yield* orchestrator.dispatch({
      type: "queue.resume",
      commandId: CommandId.make("resume:tab"),
      threadId: tab,
    });
    const userRun = (yield* projections.getThreadRecords(tab, ["runs"])).runs.at(-1)!;
    assert.notEqual(userRun.id, first.id);
    yield* play(yield* runEnded(userRun, "completed"));
    assert.deepEqual(
      (yield* reports).map((message) => message.notification?.outcome),
      ["completed"],
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("an automatic wake in the thread reports no second finish", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const pr = ThreadId.make("thread:pr");
    const first = yield* createThread(pr, "Pull request", main, "Open the pull request");
    yield* play(yield* runEnded(first, "completed"));
    assert.lengthOf(yield* reports, 1);
    // A pull request watch wakes the thread later.
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("wake:pr"),
      threadId: pr,
      messageId: MessageId.make("message:wake:pr"),
      text: "Checks finished on pull request #42.",
      notification: { source: { kind: "monitor" }, outcome: "completed", summary: "Checks done" },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
    const wake = (yield* projections.getThreadRecords(pr, ["runs"])).runs.at(-1)!;
    assert.notEqual(wake.id, first.id);
    yield* play(yield* runEnded(wake, "completed"));
    assert.lengthOf(yield* reports, 1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a thread that resumes on its own after a usage limit reports its finish", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const limited = ThreadId.make("thread:limited");
    const first = yield* createThread(limited, "Limited", main, "Clamp the years");
    const now = yield* DateTime.now;
    const failed = yield* runEnded(first, "failed");
    yield* play(failed, {
      id: EventId.make("event:limited-error"),
      type: "turn-item.updated",
      threadId: limited,
      occurredAt: now,
      payload: {
        id: TurnItemId.make("item:limited-error"),
        type: "error",
        threadId: limited,
        runId: first.id,
        nodeId: first.rootNodeId!,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "failed",
        title: "Usage limit reached",
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        failure: {
          class: "usage_limit",
          message: "Plan limit reached.",
          code: "usageLimitExceeded",
          retryable: null,
          resetAt: DateTime.formatIso(DateTime.add(now, { minutes: 1 })),
        },
      },
    });
    assert.deepEqual(
      (yield* reports).map((message) => message.notification?.outcome),
      ["failed"],
    );

    // The usage limit recovery arms, then resumes the thread once the limit resets.
    const shell = Effect.map(orchestrator.getShellSnapshot(), (snapshot) =>
      snapshot.threads.find((thread) => thread.id === limited),
    );
    const arm = limitRecoveryCommand((yield* shell)!, true, DateTime.toEpochMillis(now));
    assert(arm?.type === "thread.metadata.update" && arm.limitRecovery != null);
    yield* orchestrator.autoArmLimitRecovery({
      commandId: arm.commandId,
      threadId: arm.threadId,
      limitRecovery: arm.limitRecovery,
    });
    yield* TestClock.adjust("1 minute");
    const resume = limitRecoveryCommand(
      (yield* shell)!,
      true,
      DateTime.toEpochMillis(yield* DateTime.now),
    );
    assert(resume?.type === "message.dispatch");
    yield* orchestrator.dispatch(resume);
    const resumed = (yield* projections.getThreadRecords(limited, ["runs"])).runs.find(
      (run) => run.userMessageId === resume.messageId,
    )!;
    assert.equal(resumed.usageLimitContinuationOfRunId, first.id);

    // Its finish reports once.
    const finished = yield* runEnded(resumed, "completed");
    yield* play(finished);
    yield* play({ ...finished, id: EventId.make("event:limited-finished-again") });
    // A replay of the failure does not report it twice.
    yield* play({ ...failed, id: EventId.make("event:limited-failed-again") });
    assert.deepEqual(
      (yield* reports).map((message) => message.notification?.outcome),
      ["failed", "completed"],
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a copy or side chat reports only when the main chat wrote in it", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread(main, "Hugo", undefined, "Split BOU-12");
    const launched = ThreadId.make("thread:launched");
    const launchedRun = yield* createThread(launched, "Clamp", main, "Clamp the years");
    yield* play(yield* runEnded(launchedRun, "completed"));
    const fork = (targetThreadId: ThreadId, by: "user" | "main", sideChat = false) =>
      orchestrator.dispatch({
        type: "thread.fork",
        commandId: CommandId.make(`fork:${targetThreadId}`),
        sourceThreadId: launched,
        targetThreadId,
        sourcePoint: { type: "run", runId: launchedRun.id },
        ...(sideChat ? { sideChat: true } : {}),
        createdBy: by === "user" ? "user" : "agent",
        creationSource: by === "user" ? "web" : "mcp",
      });
    /** Starts a run in `threadId` with a message, then has it wait for the user. */
    const waits = (
      threadId: ThreadId,
      kind: "user_input" | "command",
      from: ThreadId | undefined,
    ) =>
      Effect.gen(function* () {
        yield* send(threadId, "Carry on", from);
        const run = (yield* projections.getThreadRecords(threadId, ["runs"])).runs.at(-1)!;
        yield* play(...(yield* asked(run, RuntimeRequestId.make(`request:${threadId}`), kind)));
      });

    // The user's copy and side chat still answer to the main chat, but it did not start them.
    const copy = ThreadId.make("thread:user-copy");
    yield* fork(copy, "user");
    assert.deepEqual((yield* orchestrator.getThreadShell(copy))?.spawnedBy, { threadId: main });
    yield* waits(copy, "user_input", undefined);
    const side = ThreadId.make("thread:side-chat");
    yield* fork(side, "user", true);
    yield* waits(side, "command", undefined);
    // A copy the main chat made and wrote in reports like the thread it copies.
    const mainCopy = ThreadId.make("thread:main-copy");
    yield* fork(mainCopy, "main");
    yield* waits(mainCopy, "user_input", main);

    assert.deepEqual(
      (yield* reports).map((message) =>
        message.notification?.source.kind === "subagent"
          ? `${message.notification.source.childThreadId} ${message.notification.outcome}`
          : "",
      ),
      [`${launched} completed`, `${mainCopy} updated`],
    );
  }).pipe(Effect.provide(layerTest)),
);
