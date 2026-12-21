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

import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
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
    const now = yield* DateTime.now;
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
    const question = {
      id: EventId.make("event:keyboard-question"),
      type: "runtime-request.updated",
      threadId: keyboard,
      runId: keyboardRun.id,
      occurredAt: now,
      payload: {
        id: requestId,
        nodeId: keyboardRun.rootNodeId!,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: now,
        resolvedAt: null,
      },
    } satisfies OrchestrationV2DomainEvent;
    const card = {
      id: EventId.make("event:keyboard-card"),
      type: "turn-item.updated",
      threadId: keyboard,
      runId: keyboardRun.id,
      nodeId: keyboardRun.rootNodeId!,
      occurredAt: now,
      payload: {
        id: TurnItemId.make("item:keyboard-card"),
        threadId: keyboard,
        runId: keyboardRun.id,
        nodeId: keyboardRun.rootNodeId!,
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
        type: "user_input_request",
        requestId,
        questions: [
          {
            id: "step",
            header: "Step",
            question: "Page Up and Page Down: 10 years or 1?",
            options: [],
          },
        ],
      },
    } satisfies OrchestrationV2DomainEvent;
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

    yield* reactor.handle(yield* runEnded(brokenRun, "failed"));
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
