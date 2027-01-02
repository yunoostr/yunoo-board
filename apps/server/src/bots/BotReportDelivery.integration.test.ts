// When the report of a thread reaches the bot's main chat: in the turn under way, or in one of its own.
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
  ProviderInstanceId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
} from "@yunoo/contracts";
import type * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { ReportDelivery } from "../orchestration-v2/ReportDelivery.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../orchestration-v2/testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as BotChildReports from "./BotChildReports.ts";
import * as BotReportDelivery from "./BotReportDelivery.ts";
import * as Bots from "./Bots.ts";
import { ownerRequest } from "./ownerRequest.ts";
import { unattended } from "./threadChain.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1-codex" };
const hugo = BotId.make("hugo");
const main = ThreadId.make("bot-main:hugo:1");
const child = ThreadId.make("thread:child");

type Dispatch = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;

/** A bot's main chat on the real engine, with one thread it started and that is still at work. */
const withChild = <A, E, R>(
  options: {
    readonly createsBots?: boolean;
    /** What asks for the work the thread does; the user when left out. */
    readonly askedBy?: Partial<Dispatch>;
  },
  test: (chat: {
    /** What the agent of the main chat got, a list for each turn. */
    readonly turns: Effect.Effect<ReadonlyArray<ReadonlyArray<string>>>;
    readonly say: (
      threadId: ThreadId,
      text: string,
      more?: Partial<Dispatch>,
    ) => Effect.Effect<void, Orchestrator.OrchestratorV2Error, Orchestrator.OrchestratorV2>;
    /** Lets the turn of a thread end. */
    readonly end: (threadId: ThreadId) => Effect.Effect<void>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const started = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const turns = yield* Ref.make<ReadonlyArray<ReadonlyArray<string>>>([]);
    const ends = new Map([
      [main, yield* Queue.unbounded<void>()],
      [child, yield* Queue.unbounded<void>()],
    ]);
    const own = (text: string) => text.split("\n").at(-1)!;
    // One session serves both threads, so each turn that is held names its own.
    const held: Array<ThreadId> = [];
    const capturing = makeCapturingCodexAdapter(started, {
      response: "Done.",
      modelSelection,
      holdTurn: Effect.suspend(() => Queue.take(ends.get(held.shift()!)!)),
    });
    const adapter: ProviderAdapter.ProviderAdapterV2["Service"] = {
      ...capturing,
      openSession: (input) =>
        capturing.openSession(input).pipe(
          Effect.map((session) => ({
            ...session,
            startTurn: (turn: ProviderAdapter.ProviderAdapterV2TurnInput) =>
              Effect.suspend(() => {
                held.push(turn.threadId);
                return turn.threadId === main
                  ? Ref.update(turns, (all) => [...all, [own(turn.message.text)]])
                  : Effect.void;
              }).pipe(Effect.andThen(session.startTurn(turn))),
            steerTurn: (steer: ProviderAdapter.ProviderAdapterV2SteerInput) =>
              steer.threadId === main
                ? Ref.update(turns, (all) => [
                    ...all.slice(0, -1),
                    [...all.at(-1)!, own(steer.message.text)],
                  ])
                : Effect.void,
          })),
        ),
    };
    const layerDatabase = SqlitePersistence.layerMemory;
    const layerProjections = ProjectionStore.layer.pipe(
      Layer.provide(NodeCrypto.layerDigest),
      Layer.provide(layerDatabase),
    );
    const layerBots = Layer.mock(Bots.Bots)({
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
          ...(options.createsBots === true ? { createsBots: true } : {}),
          mainThreadId: main,
          createdAt: "2026-12-21T00:00:00.000Z",
          updatedAt: "2026-12-21T00:00:00.000Z",
          instructions: "",
          folder: "/home/user/.yunoo/bots/hugo",
        }),
    });
    const layerTest = Layer.effectDiscard(
      Effect.flatMap(BotChildReports.BotChildReports, (reports) => reports.start()),
    ).pipe(
      Layer.provideMerge(BotChildReports.layer),
      Layer.provideMerge(
        ProviderReplayHarness.layerWithRegistry(
          { name: "bot-report-delivery" },
          ProviderAdapterRegistry.layerFromAdapters([adapter]),
          { databaseLayer: layerDatabase, runEffectWorker: false },
        ).pipe(Layer.provideMerge(BotReportDelivery.layer)),
      ),
      Layer.provideMerge(Layer.mergeAll(layerDatabase, layerProjections, layerBots)),
    );
    let sent = 0;
    const say = (threadId: ThreadId, text: string, more: Partial<Dispatch> = {}) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("1 minute");
        sent += 1;
        yield* (yield* Orchestrator.OrchestratorV2).dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`say:${sent}`),
          threadId,
          messageId: MessageId.make(`said:${sent}`),
          text,
          attachments: [],
          ...(more.notification === undefined
            ? { dispatchMode: { type: "start_immediately" }, deliveryIntent: "auto" }
            : { dispatchMode: { type: "queue_after_active" } }),
          createdBy: "user",
          creationSource: "web",
          ...more,
        });
      });
    return yield* Effect.gen(function* () {
      yield* open(main);
      yield* say(main, "split the work", options.askedBy);
      yield* settle;
      yield* open(child, main);
      yield* say(child, "work", FROM_MAIN);
      yield* settle;
      return yield* test({
        turns: Ref.get(turns),
        say,
        end: (threadId) => Queue.offer(ends.get(threadId)!, undefined).pipe(Effect.asVoid),
      });
    }).pipe(Effect.provide(layerTest));
  });

const FROM_MAIN = {
  createdBy: "agent",
  creationSource: "mcp",
  senderThreadId: main,
} as const;
const SCHEDULED = { scheduledTaskId: ScheduledTaskId.make("task") };
/** A command of the bot's own ended: no one wrote that. */
const COMMAND_ENDED = {
  createdBy: "agent",
  creationSource: "server",
  notification: {
    source: { kind: "command" },
    outcome: "completed",
    summary: "tests passed",
  },
} satisfies Partial<Dispatch>;
const FINISHED = `The thread "Work" you started finished. Read it with yunoo_thread_read, threadId ${child}, then tell the user where the work stands.`;

const open = (threadId: ThreadId, from?: ThreadId) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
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
      ...(from === undefined
        ? { createdBy: "user", creationSource: "web" }
        : { spawnedBy: { threadId: from }, createdBy: "agent", creationSource: "mcp" }),
    });
  });

/** Runs the agents' work, and what it sets off, until nothing is left to do. */
const settle = Effect.gen(function* () {
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;
  for (let round = 0; round < 60; round += 1) {
    yield* worker.drain();
    yield* Effect.yieldNow;
    yield* executor.withLock(main, Effect.void);
    yield* executor.withLock(child, Effect.void);
  }
});

const write = (event: OrchestrationV2DomainEvent) =>
  Effect.flatMap(EventSink.EventSinkV2, (sink) => sink.write({ events: [event] }));

/** What the turn of the main chat may do now: create a bot, and change an automation. */
const rights = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const shell = (yield* orchestrator.getThreadShell(main))!;
  return {
    createsBots: (yield* ownerRequest(orchestrator, shell, main)).type === "owner",
    changesAutomations: (yield* unattended(orchestrator, shell)) === null,
  };
});

const mainChat = Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
  orchestrator.getThreadProjection(main),
);

/** A report of the thread, at the moment a test needs one. */
const report = (text: string) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`report:${text}`),
      threadId: main,
      messageId: Orchestrator.botChildReportMessageId(child, text),
      text,
      notification: {
        source: { kind: "subagent", childThreadId: child },
        outcome: "completed",
        summary: text,
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    }),
  );

/** What is in the main chat's queue, with the turn each message waits to join. */
const waiting = Effect.map(mainChat, ({ runs, messages }) =>
  runs.flatMap((run) =>
    run.status === "queued"
      ? [
          [
            messages.find((message) => message.id === run.userMessageId)?.text,
            run.steerWhenReadyRunId,
          ],
        ]
      : [],
  ),
);

it.effect("gives a report to the turn under way, once, and reports the next work too", () =>
  withChild({}, ({ turns, say, end }) =>
    Effect.gen(function* () {
      const before = yield* rights;
      yield* end(child);
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work", FINISHED]]);
      // This bot may not create bots, so only the other right counts.
      assert.isTrue(before.changesAutomations);
      assert.isTrue((yield* rights).changesAutomations);

      // The user's own turn in the thread is no news; the main chat's next one is.
      yield* say(child, "a detail from the user");
      yield* settle;
      yield* end(child);
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work", FINISHED]]);
      yield* say(child, "more work", FROM_MAIN);
      yield* settle;
      yield* end(child);
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work", FINISHED, FINISHED]]);

      // Nothing is left to start a turn with.
      yield* end(main);
      yield* settle;
      const { runs, messages } = yield* mainChat;
      assert.lengthOf(yield* turns, 1);
      assert.deepEqual(
        runs.map((run) => run.status),
        ["completed"],
      );
      assert.lengthOf(
        messages.filter((message) => message.notification !== undefined),
        2,
      );
    }),
  ),
);

it.effect("gives a report that comes while the turn starts to that turn", () =>
  withChild({}, ({ turns, say, end }) =>
    Effect.gen(function* () {
      yield* end(main);
      yield* settle;
      yield* say(main, "where are we?");
      yield* end(child);
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work"], ["where are we?", FINISHED]]);
    }),
  ),
);

it.effect("leaves the turn that asks for two bots its right to create them", () =>
  withChild({ createsBots: true }, ({ turns, say, end }) =>
    Effect.gen(function* () {
      yield* end(main);
      yield* settle;
      yield* say(main, "create two bots");
      yield* settle;
      assert.isTrue((yield* rights).createsBots);
      // The report comes between the two.
      yield* end(child);
      yield* settle;
      assert.isTrue((yield* rights).createsBots);
      // It holds back nothing the user writes next.
      yield* say(main, "the second one in blue");
      yield* settle;
      assert.deepEqual(yield* turns, [
        ["split the work"],
        ["create two bots", "the second one in blue"],
      ]);
      yield* end(main);
      yield* settle;
      assert.deepEqual((yield* turns).slice(2), [[FINISHED]]);
    }),
  ),
);

it.effect("keeps a report out of a turn the user may still ask for bots in", () =>
  withChild({ createsBots: true }, ({ turns, say, end }) =>
    Effect.gen(function* () {
      yield* end(main);
      yield* settle;
      yield* say(main, "tests passed", COMMAND_ENDED);
      yield* settle;
      yield* end(child);
      yield* settle;
      yield* say(main, "create two bots");
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work"], ["tests passed", "create two bots"]]);
      assert.isTrue((yield* rights).createsBots);
      yield* end(main);
      yield* settle;
      assert.deepEqual((yield* turns).slice(2), [[FINISHED]]);
    }),
  ),
);

it.effect("keeps it out of such a turn while it starts, and lets the user's request in", () =>
  withChild({ createsBots: true }, ({ turns, say, end }) =>
    Effect.gen(function* () {
      yield* end(main);
      yield* settle;
      yield* say(main, "tests passed", COMMAND_ENDED);
      const starting = (yield* mainChat).runs.at(-1)!;
      yield* report("news");
      assert.deepEqual(yield* waiting, [["news", starting.id]]);
      yield* say(main, "create two bots");
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work"], ["tests passed", "create two bots"]]);
      assert.deepEqual(yield* waiting, [["news", undefined]]);
      assert.isTrue((yield* rights).createsBots);
    }),
  ),
);

it.effect("decides when the report is delivered, not when it comes", () =>
  withChild({}, ({ turns, say, end }) =>
    Effect.gen(function* () {
      yield* end(main);
      yield* settle;
      yield* say(main, "change the automation");
      const starting = (yield* mainChat).runs.at(-1)!;
      yield* report("news");
      assert.deepEqual(yield* waiting, [["news", starting.id]]);
      // The thread is at a person's work when it reports, and no longer once the agent is ready.
      yield* say(child, "nightly check", SCHEDULED);
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work"], ["change the automation"]]);
      assert.deepEqual(yield* waiting, [["news", undefined]]);
      assert.isTrue((yield* rights).changesAutomations);
    }),
  ),
);

it.effect("keeps what a scheduled task set off out of a turn the user asked for", () =>
  withChild({ askedBy: SCHEDULED }, ({ turns, say, end }) =>
    Effect.gen(function* () {
      assert.isFalse((yield* rights).changesAutomations);
      yield* end(main);
      yield* settle;
      yield* say(main, "change the automation");
      yield* settle;
      yield* end(child);
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work"], ["change the automation"]]);
      assert.isTrue((yield* rights).changesAutomations);
      yield* end(main);
      yield* settle;
      assert.deepEqual((yield* turns).slice(2), [[FINISHED]]);
    }),
  ),
);

it.effect("gives it to the scheduled task's own turn, which has nothing to lose", () =>
  withChild({ createsBots: true, askedBy: SCHEDULED }, ({ turns, end }) =>
    Effect.gen(function* () {
      yield* end(child);
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work", FINISHED]]);
      assert.deepEqual(yield* rights, { createsBots: false, changesAutomations: false });
    }),
  ),
);

it.effect("leaves the question a turn waits on open, and waits", () =>
  withChild({}, ({ turns, end }) =>
    Effect.gen(function* () {
      const run = (yield* mainChat).runs[0]!;
      const now = yield* DateTime.now;
      const id = RuntimeRequestId.make("request:main");
      yield* write({
        id: EventId.make("asks"),
        type: "runtime-request.updated",
        threadId: main,
        runId: run.id,
        occurredAt: now,
        payload: {
          id,
          nodeId: run.rootNodeId!,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: now,
          resolvedAt: null,
        },
      });
      yield* end(child);
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work"]]);
      const { runtimeRequests, runs } = yield* mainChat;
      assert.deepEqual(
        runtimeRequests.map((request) => [request.id, request.status]),
        [[id, "pending"]],
      );
      assert.equal(runs.at(-1)?.status, "queued");
    }),
  ),
);

it.effect("judges the thread as it was when it reported, too", () =>
  withChild({}, ({ say }) =>
    Effect.gen(function* () {
      const { mayJoin } = yield* ReportDelivery;
      const joins = (sentAt: DateTime.Utc) =>
        mayJoin({ threadId: main, childThreadId: child, sentAt });
      assert.isTrue(yield* joins(yield* DateTime.now));
      yield* say(child, "nightly check", SCHEDULED);
      yield* settle;
      const reported = yield* DateTime.now;
      assert.isFalse(yield* joins(reported));
      // A user who writes there since changes nothing to what was reported.
      yield* say(child, "a detail from the user");
      yield* settle;
      assert.isFalse(yield* joins(reported));
      assert.isTrue(yield* joins(yield* DateTime.now));
    }),
  ),
);

it.effect("joins nothing once the user stops the turn that was starting", () =>
  withChild({}, ({ turns, say, end }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* end(main);
      yield* settle;
      yield* say(main, "where are we?");
      yield* report("before");
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make("stop"),
        threadId: main,
      });
      yield* report("after");
      yield* settle;
      // What waited when the user stopped waits for the user; a later report opens its own turn.
      assert.deepEqual(yield* turns, [["split the work"], ["after"]]);
      assert.deepEqual(
        (yield* waiting).map(([text]) => text),
        ["before"],
      );
      // Nor does it keep the next report out of that turn.
      yield* report("later");
      yield* settle;
      assert.deepEqual(yield* turns, [["split the work"], ["after", "later"]]);
    }),
  ),
);
