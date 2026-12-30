import {
  BotId,
  BotNotFoundError,
  IssueTrackerKind,
  ProjectId,
  type AutomationGraph,
  type AutomationValue,
  type AutomationId,
  type BotDetails,
  type WorkflowRun,
} from "@yunoo/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Scheduler from "effect/Scheduler";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import marksInUtc from "../persistence/Migrations/162_AutomationMarksInUtc.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as IssueService from "../issue/IssueService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { makeStorageHealth, StorageHealth } from "../workflows/storageWait.ts";
import { layer as forgeLayer, WorkflowForge } from "../workflows/WorkflowForge.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationReview from "./AutomationReview.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { fakeTracker, issueOf, pullRequestOf } from "./testing/fakeTracker.ts";
import { triedRun } from "./testing/launch.ts";
import { madeOfTask, taskGraph } from "./testing/scheduledTask.ts";
import * as Bots from "../bots/Bots.ts";
import * as Option from "effect/Option";

interface Started {
  readonly key: string;
  readonly trigger: unknown;
}

const heldRun: WorkflowRun = {
  runId: "held",
  workflow: "held",
  version: 1,
  title: "held",
  status: "waiting",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  endedAt: null,
};

const setup = Effect.fnUntraced(function* (
  options: {
    readonly on?: boolean;
    readonly bots?: Layer.Layer<Bots.Bots>;
    /** Each start writes its run, ended, left open or going on: what counts starts sees it. */
    readonly recordRuns?: boolean | "open" | "going";
    /** In place of the stand-in. */
    readonly forge?: Layer.Layer<WorkflowForge>;
  } = {},
) {
  const started: Array<Started> = [];
  /** The runs that were stopped. */
  const cancelled: Array<string> = [];
  /** While set, a start waits on it: a start under way, for a test to cut short. */
  const gate: {
    entered?: Deferred.Deferred<void>;
    open?: Deferred.Deferred<void>;
    /** Runs once, on the next look at a version: what counts bots does so after it read the runs. */
    counting?: Effect.Effect<void>;
  } = {};
  const database = yield* Layer.build(SqlitePersistence.layerMemory);
  const sql = Context.get(database, SqlClient.SqlClient);
  /** Starts that fail before one goes through, as an engine busy restarting does. */
  const failing = {
    starts: 0,
    refused: 0,
    stopped: false,
    unregistered: false,
    registeredAfter: Infinity,
    /** The items whose start fails each time. */
    items: [] as Array<string>,
    /** Fails once the gate opens. */
    gated: false,
    /** Starts whose run is stored and taken, but whose answer fails. */
    answers: 0,
    /** The starts that still go through, a moment each, before an outage. */
    until: Infinity,
  };
  /** The question of every run, as the engine has it, and the answers it took. */
  const asked: {
    at: "soon" | "open" | "stopped" | "retired";
    answers: Array<string>;
    /** Why the engine takes no answer. */
    refusal?: string;
    /** It takes none as the run cannot go on: whether it is only not loaded yet. */
    held?: boolean;
  } = {
    at: "open",
    answers: [],
  };
  /** What does not run now though it should. */
  const health = {
    stopped: false,
    aside: new Map<string, "unreadable" | "broken">(),
    unread: false,
  };
  const tracker = fakeTracker();
  const settings = ServerSettings.layerTest({ automationsEnabled: options.on ?? true });
  const layer = AutomationRuns.layerTest.pipe(
    Layer.provide(options.bots ?? Layer.empty),
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.effect(
          Automations.Automations,
          Effect.map(Automations.Automations, (automations) => ({
            ...automations,
            version: (id: AutomationId, version: number) =>
              Effect.suspend(() => {
                const { counting = Effect.void } = gate;
                delete gate.counting;
                return Effect.andThen(counting, automations.version(id, version));
              }),
          })),
        ).pipe(Layer.provide(Automations.layer)),
        AutomationInbox.layer,
      ),
    ),
    Layer.provide(
      Layer.mock(Workflows.Workflows)({
        start: (workflow, input, start) =>
          Effect.gen(function* () {
            if (failing.unregistered) {
              failing.registeredAfter -= 1;
              failing.unregistered = failing.registeredAfter > 0;
              return yield* new Workflows.WorkflowNotRegisteredError({ workflow });
            }
            if (failing.stopped) {
              return yield* new Workflows.WorkflowInputError({ problem: "Workflows are stopped." });
            }
            if (failing.refused > 0) {
              failing.refused -= 1;
              return yield* new Workflows.WorkflowInputError({
                problem: "It does not fit.",
                final: true,
              });
            }
            if (failing.items.some((item) => start.idempotencyKey.endsWith(`/${item}`))) {
              return yield* Effect.die(new Error("This one never starts."));
            }
            if (failing.until === 0) return yield* Effect.die(new Error("The engine is down."));
            if (failing.until < Infinity) {
              failing.until -= 1;
              yield* TestClock.adjust("1 millis");
            }
            if (failing.starts > 0) {
              failing.starts -= 1;
              return yield* Effect.die(new Error("The engine is restarting."));
            }
            if (gate.entered !== undefined && gate.open !== undefined) {
              yield* Deferred.succeed(gate.entered, undefined);
              yield* Deferred.await(gate.open);
            }
            if (failing.gated) return yield* Effect.die(new Error("The engine is restarting."));
            started.push({ key: start.idempotencyKey, trigger: input });
            const runId = `run-${started.length}`;
            if (options.recordRuns !== undefined && options.recordRuns !== false) {
              const at = DateTime.formatIso(yield* DateTime.now);
              const open = options.recordRuns !== true;
              yield* sql`
                INSERT INTO workflow_runs (
                  run_id, workflow, version, engine_tag, idempotency_key, title, status,
                  started_at, updated_at, ended_at
                ) VALUES (
                  ${runId}, ${workflow}, 1, 'tag', ${start.idempotencyKey}, 'run',
                  ${open ? "waiting" : "succeeded"}, ${at}, ${at}, ${open ? null : at}
                )
              `.pipe(Effect.orDie);
              // The engine took it, and it went through its step.
              if (options.recordRuns !== "open") {
                yield* sql`
                  INSERT INTO workflow_steps (run_id, name, kind, status, attempts, started_at)
                  VALUES (${runId}, 'tell', 'step', 'succeeded', 1, ${at})
                `.pipe(Effect.orDie);
              }
            }
            if (failing.answers > 0) {
              failing.answers -= 1;
              return yield* Effect.die(new Error("The answer was lost."));
            }
            return { runId };
          }),
        get: (runId) =>
          asked.at === "stopped"
            ? Effect.fail(new Workflows.WorkflowInputError({ problem: "Workflows are stopped." }))
            : Effect.succeed({
                run: { ...heldRun, runId, retired: asked.at === "retired" },
                steps: [],
                references: [],
                questions:
                  asked.at === "open" || asked.at === "retired"
                    ? [{ runId, name: "ok", request: {}, askedAt: heldRun.startedAt, thread: null }]
                    : [],
              }),
        answer: (_runId, name) =>
          asked.held !== undefined
            ? new Workflows.WorkflowAnswerHeldError({ workflow: "w", isLoading: asked.held })
            : asked.refusal === undefined
              ? Effect.sync(() => void asked.answers.push(name))
              : Effect.fail(new Workflows.WorkflowInputError({ problem: asked.refusal })),
        cancelQueued: (runId) =>
          Effect.sync(() => {
            cancelled.push(runId);
            return true;
          }),
        cancel: (runId) =>
          Effect.sync(() => {
            cancelled.push(runId);
            return true;
          }),
      }),
    ),
    Layer.provide(
      Layer.mock(WorkflowDefinitions)({
        health: Effect.succeed(health),
        read: Effect.succeed({
          directory: "",
          single: false,
          files: [],
          problems: [],
          revision: 0,
          problem: null,
        }),
      }),
    ),
    Layer.provide(options.forge ?? Layer.succeed(WorkflowForge, tracker.service)),
    Layer.provideMerge(settings),
    Layer.provide(Layer.merge(SecureRandom.layerWebCrypto, Digest.layerWebCrypto)),
    Layer.provideMerge(Layer.succeedContext(database)),
  );
  return { health, started, cancelled, failing, asked, gate, tracker, layer };
});

const at = (iso: string) => TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(iso)));

const automationWith = Effect.fnUntraced(function* (
  trigger: AutomationGraph["trigger"],
  whileRunning?: AutomationGraph["whileRunning"],
) {
  const automations = yield* Automations.Automations;
  const created = yield* automations.create({
    name: "Point du lundi",
    graph: {
      trigger,
      steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Bonjour" }] }],
      links: [{ from: "trigger", to: "tell" }],
      ...(whileRunning === undefined ? {} : { whileRunning }),
    },
  });
  yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
  yield* automations.setEnabled({ id: created.id, enabled: true });
  return created.id;
});

/** Leaves an unfinished run behind, as one that waits would. */
const running = (id: AutomationId, count: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (let index = 0; index < count; index++) {
      yield* sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status,
          started_at, updated_at
        ) VALUES (
          ${`held-${index}`}, ${Automations.workflowName(id)}, 1, 'tag', ${`held-${index}`},
          'held', 'waiting', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'
        )
      `;
    }
  });

const events = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly kind: string; readonly count: number }>`
    SELECT kind, count FROM automation_events ORDER BY event_id
  `;
});

const daily = {
  type: "time",
  time: "09:00",
  weekdays: [],
  timeZone: "Europe/Paris",
} as const;

/** Publishes a version of `id` that the trigger `trigger` starts. */
const republish = (id: AutomationId, trigger: AutomationGraph["trigger"]) =>
  Effect.gen(function* () {
    const automations = yield* Automations.Automations;
    const current = yield* automations.find({ id });
    const saved = yield* automations.updateDraft({
      id,
      graph: { ...current.draft.graph, trigger },
      revision: current.draft.revision,
    });
    yield* automations.publish({
      id,
      baseVersion: current.publishedVersion,
      revision: saved.draft?.revision ?? -1,
    });
  });

/**
 * An automation with a bot step on new issues of project-1, turned on at 09:00, with twenty
 * starts since: the next one pauses it.
 */
const pausedBot = (
  tracker: ReturnType<typeof fakeTracker>,
  trigger: AutomationGraph["trigger"] = opened("project-1"),
  whileRunning: AutomationGraph["whileRunning"] = "queue",
) =>
  Effect.gen(function* () {
    yield* runMigrations();
    const runs = yield* AutomationRuns.AutomationRuns;
    const automations = yield* Automations.Automations;
    const sql = yield* SqlClient.SqlClient;
    yield* at("2026-12-23T09:00:00.000Z");
    const created = yield* automations.create({
      name: "Tri",
      graph: {
        trigger,
        steps: [{ id: "sort", title: "", type: "bot", bot: "bot-1", brief: [{ text: "Trie" }] }],
        links: [{ from: "trigger", to: "sort" }],
        whileRunning,
      },
    });
    const id = created.id;
    yield* automations.publish({ id, baseVersion: null, revision: 0 });
    yield* runs.setEnabled({ id, enabled: true });
    yield* runs.sweep;
    yield* Effect.forEach(
      Array.from({ length: 20 }, (_, index) => `before-${id}-${index}`),
      (key) =>
        sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status,
          started_at, updated_at, ended_at
        ) VALUES (
          ${key}, ${Automations.workflowName(id)}, 1, 'tag', ${key}, 'loop', 'succeeded',
          '2026-12-23T09:00:30.000Z', '2026-12-23T09:00:30.000Z', '2026-12-23T09:00:30.000Z'
        )
      `,
    );
    const listed = Effect.map(automations.list, (list) =>
      list.automations.find((each) => each.id === id),
    );
    const issuesAt = (at: string, from: number, count: number) => {
      for (let index = from; index < from + count; index++) {
        tracker.issues.push(issueOf({ key: String(index), createdAt: at, updatedAt: at }));
      }
    };
    return { id, listed, issuesAt };
  });

describe("AutomationRuns", () => {
  it.effect("goes on with what was published before its start was held to the infos it gives", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T07:00:00.000Z");
        const graph = (message: AutomationValue): AutomationGraph => ({
          trigger: daily,
          steps: [{ id: "tell", title: "", type: "notify", message }],
          links: [{ from: "trigger", to: "tell" }],
        });
        const { id } = yield* automations.create({ name: "Tri", graph: graph([{ text: "Hi" }]) });
        yield* automations.publish({ id, baseVersion: null, revision: 0 });
        // As an earlier version of Yunoo let it be published.
        const before = JSON.stringify(graph([{ ref: { step: "trigger", path: ["title"] } }]));
        yield* sql`UPDATE automations SET draft_json = ${before}`;
        yield* sql`UPDATE automation_versions SET graph_json = ${before}`;
        yield* runs.setEnabled({ id, enabled: true });
        yield* runs.setEnabled({ id, enabled: false });
        assert.isTrue((yield* runs.setEnabled({ id, enabled: true })).enabled);
        yield* runs.sweep;
        yield* at("2026-12-23T08:00:30.000Z");
        yield* runs.sweep;
        assert.lengthOf(harness.started, 1);
        const refused = yield* Effect.flip(
          runs.publish({ id, baseVersion: 1, revision: 0 }, false),
        );
        assert.strictEqual(refused._tag, "AutomationGraphError");
        assert.deepStrictEqual(
          "problems" in refused ? refused.problems.map(({ code, step }) => [code, step]) : [],
          [["triggerGivesNoInfo", "tell"]],
        );
        assert.isTrue((yield* automations.find({ id })).enabled);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts a time in its own zone, and once on waking for a time missed asleep", () =>
    Effect.gen(function* () {
      const { started, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T00:00:00.000Z");
        yield* automationWith(daily);
        yield* runs.sweep;
        // 09:00 in Paris is 08:00 UTC in winter.
        yield* at("2026-12-23T07:59:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 0);
        yield* at("2026-12-23T08:00:20.000Z");
        yield* runs.sweep;
        yield* runs.sweep;
        assert.deepStrictEqual(
          started.map((run) => run.trigger),
          [{ trigger: { scheduledAt: "2026-12-23T08:00:00.000Z" } }],
        );
        // Asleep from before 09:00 on the 24th and 25th, awake at 19:00 on the 25th.
        yield* at("2026-12-25T18:00:00.000Z");
        yield* runs.sweep;
        assert.deepStrictEqual(started.at(-1)?.trigger, {
          trigger: { scheduledAt: "2026-12-25T08:00:00.000Z", late: true },
        });
        assert.lengthOf(started, 2);
        // Asleep for two days: the last time is more than twelve hours old.
        yield* at("2026-12-28T07:00:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 2);
        assert.deepStrictEqual(yield* events, [{ kind: "missed", count: 1 }]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("pauses an automation with a bot step that starts too often, and says so", () =>
    Effect.gen(function* () {
      const { started, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T07:00:00.000Z");
        const created = yield* automations.create({
          name: "Tri",
          graph: {
            trigger: daily,
            steps: [
              { id: "sort", title: "", type: "bot", bot: "bot-1", brief: [{ text: "Trie" }] },
            ],
            links: [{ from: "trigger", to: "sort" }],
          },
        });
        yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
        yield* automations.setEnabled({ id: created.id, enabled: true });
        yield* runs.sweep;
        // Starts in the hour before, as a bot making what starts it again would leave.
        const startsBefore = (day: string, count: number) =>
          Effect.forEach(
            Array.from({ length: count }, (_, index) => `${day}-${index}`),
            (key) =>
              sql`
              INSERT INTO workflow_runs (
                run_id, workflow, version, engine_tag, idempotency_key, title, status,
                started_at, updated_at, ended_at
              ) VALUES (
                ${key}, ${Automations.workflowName(created.id)}, 1, 'tag', ${key}, 'loop',
                'succeeded', ${`${day}T07:30:00.000Z`}, ${`${day}T07:30:00.000Z`},
                ${`${day}T07:31:00.000Z`}
              )
            `,
          );
        yield* startsBefore("2026-12-23", 19);
        yield* at("2026-12-23T08:00:20.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 1);
        yield* startsBefore("2026-12-24", 20);
        yield* at("2026-12-24T08:00:20.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 1);
        const after = yield* automations.find({ id: created.id });
        assert.isFalse(after.enabled);
        assert.deepStrictEqual(yield* events, [{ kind: "cancelled", count: 1 }]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect(
    "keeps what comes while a bot step's automation is paused, and starts or drops it",
    () =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
          // Forty issues at once: none starts, none is lost.
          issuesAt("2026-12-23T09:01:00.000Z", 0, 40);
          yield* at("2026-12-23T09:02:00.000Z");
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* runs.sweep;
          assert.lengthOf(harness.started, 0);
          assert.deepStrictEqual(
            [(yield* listed)?.enabled, (yield* listed)?.heldStarts],
            [false, 40],
          );
          // Turned back on, it counts afresh: twenty start, each once, and it stays on with the
          // twenty after still kept.
          yield* at("2026-12-23T09:05:00.000Z");
          yield* runs.setEnabled({ id, enabled: true });
          assert.lengthOf(new Set(harness.started.map((each) => each.key)), 20);
          assert.lengthOf(harness.started, 20);
          assert.deepStrictEqual(
            [(yield* listed)?.enabled, (yield* listed)?.heldStarts],
            [true, 20],
          );
          // Dropped when told, and said.
          yield* runs.setEnabled({ id, enabled: false });
          yield* runs.setEnabled({ id, enabled: true, held: "drop" });
          assert.lengthOf(harness.started, 20);
          assert.strictEqual((yield* listed)?.heldStarts, 0);
          assert.deepInclude((yield* runs.events({ id })).events[0], {
            kind: "skipped",
            about: { code: "dropped", count: 20 },
          });
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("loses nothing and starts nothing twice when turning it on is cut short", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
        issuesAt("2026-12-23T09:01:00.000Z", 0, 15);
        yield* at("2026-12-23T09:02:00.000Z");
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* runs.sweep;
        assert.strictEqual((yield* listed)?.heldStarts, 15);
        // The first start is under way when turning it on is stopped.
        harness.gate.entered = yield* Deferred.make<void>();
        harness.gate.open = yield* Deferred.make<void>();
        yield* at("2026-12-23T09:05:00.000Z");
        const turning = yield* Effect.forkChild(runs.setEnabled({ id, enabled: true }));
        yield* Deferred.await(harness.gate.entered);
        yield* Fiber.interrupt(turning);
        delete harness.gate.entered;
        delete harness.gate.open;
        assert.lengthOf(harness.started, 0);
        assert.strictEqual((yield* listed)?.heldStarts, 15);
        // Turned on again, each starts once.
        yield* runs.setEnabled({ id, enabled: true });
        assert.lengthOf(harness.started, 15);
        assert.lengthOf(new Set(harness.started.map((each) => each.key)), 15);
        assert.strictEqual((yield* listed)?.heldStarts, 0);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("drops a kept start once the automation watches another project or trigger", () =>
    Effect.gen(function* () {
      for (const trigger of [opened("project-2"), { type: "manual" } as const, daily]) {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
          issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
          yield* at("2026-12-23T09:02:00.000Z");
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* runs.sweep;
          assert.strictEqual((yield* listed)?.heldStarts, 3);
          // A new version watches something else while it is paused.
          yield* republish(id, trigger);
          yield* runs.setEnabled({ id, enabled: true });
          assert.lengthOf(harness.started, 0, trigger?.type);
          assert.strictEqual((yield* listed)?.heldStarts, 0);
          assert.include(
            (yield* events).map((event) => event.kind),
            "skipped",
          );
        }).pipe(Effect.provide(harness.layer));
      }
    }),
  );

  it.effect("drops a start tried again once the automation watches another project", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(opened("project-1"));
        const id = (yield* automations.list).automations[0]!.id;
        yield* runs.sweep;
        tracker.issues.push(
          issueOf({
            key: "1",
            createdAt: "2026-12-23T09:00:30.000Z",
            updatedAt: "2026-12-23T09:00:30.000Z",
          }),
        );
        failing.starts = 1;
        yield* at("2026-12-23T09:01:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 0);
        yield* republish(id, opened("project-2"));
        yield* at("2026-12-23T09:02:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("refuses to publish a bot step for a bot gone, or a project not its own", () =>
    Effect.gen(function* () {
      const hugo: BotDetails = {
        id: BotId.make("hugo"),
        name: "Hugo",
        role: "",
        picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
        projects: [ProjectId.make("project-1")],
        model: null,
        effort: null,
        permissions: "full-access",
        skills: [],
        mergesAlone: false,
        createdAt: "2026-12-24T00:00:00.000Z",
        updatedAt: "2026-12-24T00:00:00.000Z",
        instructions: "",
        folder: "/bots/hugo",
      };
      const { layer } = yield* setup({
        bots: Layer.mock(Bots.Bots)({
          get: (id) =>
            id === "hugo" ? Effect.succeed(hugo) : Effect.fail(new BotNotFoundError({ id })),
        }),
      });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const codesFor = (bot: string, project: string) =>
          Effect.gen(function* () {
            const created = yield* automations.create({
              name: "Tri",
              graph: {
                trigger: { type: "manual" },
                steps: [
                  { id: "sort", title: "", type: "bot", bot, project, brief: [{ text: "Trie" }] },
                ],
                links: [{ from: "trigger", to: "sort" }],
              },
            });
            const refused = yield* runs
              .publish({ id: created.id, baseVersion: null, revision: 0 }, false)
              .pipe(Effect.flip, Effect.option);
            return Option.match(refused, {
              onNone: () => [],
              onSome: (error) =>
                error._tag === "AutomationGraphError"
                  ? error.problems.map((each) => each.code)
                  : [error._tag],
            });
          });
        assert.deepStrictEqual(yield* codesFor("ghost", "project-1"), ["unknownBot"]);
        assert.deepStrictEqual(yield* codesFor("hugo", "project-2"), ["notBotProject"]);
        assert.deepStrictEqual(yield* codesFor("hugo", "project-1"), []);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("publishes the parts of a scheduled task only on an automation made of one", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const { id } = yield* automations.create({ name: "Rapport", graph: taskGraph() });
        const publish = runs.publish({ id, baseVersion: null, revision: 0 }, false);
        const refused = yield* Effect.flip(publish);
        assert.deepStrictEqual(
          refused._tag === "AutomationGraphError" &&
            refused.problems.map(({ code, step }) => [code, step]),
          [
            ["notATask", "trigger"],
            ["notATask", "prompt"],
          ],
        );
        yield* madeOfTask(id);
        yield* publish;
        yield* at("2026-12-27T12:00:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* runs.sweep;
        const listed = (yield* automations.list).automations.find((each) => each.id === id);
        assert.strictEqual(listed?.nextRunAt, "2026-12-28T09:00:00.000Z");
        assert.deepStrictEqual([listed?.trigger, listed?.steps], ["scheduledTask", ["prompt"]]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("never pauses a scheduled task for starting often, whatever steps it was given", () =>
    Effect.gen(function* () {
      const { started, layer } = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const graph = taskGraph({}, { type: "interval", everyMs: 60_000 });
        const created = yield* automations.create({
          name: "Rapport",
          graph: {
            ...graph,
            steps: [
              ...graph.steps,
              {
                id: "note",
                title: "",
                type: "issue",
                action: "comment",
                project: "project-1",
                issue: [{ text: "https://linear.app/acme/issue/ACME-1" }],
                body: [{ text: "Fait" }],
              },
            ],
            links: [...graph.links, { from: "prompt", to: "note" }],
          },
        });
        const { id } = created;
        yield* madeOfTask(id);
        yield* automations.publish({ id, baseVersion: null, revision: 0 });
        yield* runs.setEnabled({ id, enabled: true });
        for (let index = 0; index < 25; index++)
          yield* runs.runNow(yield* triedRun({ id }), "test");
        assert.lengthOf(started, 25);
        assert.isTrue((yield* automations.find({ id })).enabled);
        assert.deepStrictEqual(yield* events, []);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("a task with a bot step leaves the other automations their room, however often", () =>
    Effect.gen(function* () {
      const { started, layer } = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        yield* at("2026-12-23T07:00:00.000Z");
        const sort = {
          id: "sort",
          title: "",
          type: "bot",
          bot: "bot-1",
          brief: [{ text: "Trie" }],
        } as const;
        const graph = taskGraph({}, { type: "interval", everyMs: 60_000 });
        const task = yield* automations.create({
          name: "Rapport",
          graph: {
            ...graph,
            steps: [...graph.steps, sort],
            links: [...graph.links, { from: "prompt", to: "sort" }],
          },
        });
        yield* madeOfTask(task.id);
        const other = yield* automations.create({
          name: "Tri",
          graph: { trigger: daily, steps: [sort], links: [{ from: "trigger", to: "sort" }] },
        });
        for (const { id } of [task, other]) {
          yield* automations.publish({ id, baseVersion: null, revision: 0 });
          yield* runs.setEnabled({ id, enabled: true });
        }
        yield* runs.sweep;
        yield* at("2026-12-23T07:30:00.000Z");
        for (let index = 0; index < 65; index++)
          yield* runs.runNow(yield* triedRun({ id: task.id }), "test");
        assert.lengthOf(started, 65);
        yield* at("2026-12-23T08:00:20.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 66);
        const { automations: all } = yield* automations.list;
        assert.deepStrictEqual(
          all.map(({ enabled, heldStarts }) => [enabled, heldStarts ?? 0]),
          [
            [true, 0],
            [true, 0],
          ],
        );
        assert.deepStrictEqual(yield* events, []);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("pauses a bot step's automation when bots here start too often together", () =>
    Effect.gen(function* () {
      const { started, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T07:00:00.000Z");
        const live = (
          name: string,
          trigger: AutomationGraph["trigger"],
          step: AutomationGraph["steps"][number],
        ) =>
          Effect.gen(function* () {
            const created = yield* automations.create({
              name,
              graph: {
                trigger,
                steps: [step],
                links: [{ from: "trigger", to: "s" }],
              },
            });
            yield* automations.publish({ id: created.id, baseVersion: null, revision: 0 });
            yield* runs.setEnabled({ id: created.id, enabled: true });
            return created.id;
          });
        const works = {
          id: "s",
          title: "",
          type: "bot",
          bot: "bot-1",
          brief: [{ text: "Go" }],
        } as const;
        const others: Array<AutomationId> = [];
        for (const name of ["Rare", "Watch", "Sort", "Remind"]) {
          others.push(yield* live(name, { type: "manual" }, works));
        }
        const [rare, watch, sort, remind] = others;
        const quiet = yield* live("Pong", daily, works);
        // It writes in an app and has no bot: the bots' own limit is not its own.
        const writer = yield* live("Note", daily, {
          id: "s",
          title: "",
          type: "issue",
          action: "comment",
          project: "project-1",
          issue: [{ text: "https://linear.app/atelier/issue/VEL-1" }],
          body: [{ text: "Hi" }],
        });
        yield* runs.sweep;
        // Sixty starts of other automations with a bot step, none of this one, and nineteen of the
        // one that writes.
        const startedBy = [
          ...Array.from({ length: 1 }, () => rare!),
          ...Array.from({ length: 11 }, () => watch!),
          ...Array.from({ length: 30 }, () => sort!),
          ...Array.from({ length: 18 }, () => remind!),
          ...Array.from({ length: 19 }, () => writer),
        ].map((id, index) => ({ id, key: `ping-${index}` }));
        yield* Effect.forEach(
          startedBy,
          ({ id, key }) =>
            sql`
            INSERT INTO workflow_runs (
              run_id, workflow, version, engine_tag, idempotency_key, title, status,
              started_at, updated_at, ended_at
            ) VALUES (
              ${key}, ${Automations.workflowName(id)}, 1, 'tag', ${key}, 'ping', 'succeeded',
              '2026-12-23T07:30:00.000Z', '2026-12-23T07:30:00.000Z', '2026-12-23T07:30:00.000Z'
            )
          `,
        );
        yield* at("2026-12-23T08:00:20.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 1);
        const { automations: all } = yield* automations.list;
        assert.deepStrictEqual(
          [quiet, writer].map((id) => {
            const listed = all.find((each) => each.id === id);
            return [listed?.enabled, listed?.heldStarts ?? 0];
          }),
          [
            [false, 1],
            [true, 0],
          ],
        );
        const paused = (yield* runs.events({ id: quiet })).events.find(
          ({ kind }) => kind === "cancelled",
        );
        // Only those with a bot are counted: the one that writes is not among them.
        assert.deepStrictEqual(paused?.about, {
          code: "tooManyStartsHere",
          count: 60,
          busiest: [
            { name: "Sort", count: 30 },
            { name: "Remind", count: 18 },
            { name: "Watch", count: 11 },
          ],
        });
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("skips a missed time when told, and never runs what was missed while off", () =>
    Effect.gen(function* () {
      const { started, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        yield* at("2026-12-23T00:00:00.000Z");
        yield* automationWith({ ...daily, ifMissed: "skip" });
        yield* runs.sweep;
        yield* at("2026-12-23T10:00:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 0);
        assert.deepStrictEqual(yield* events, [{ kind: "missed", count: 1 }]);

        const other = yield* automationWith(daily);
        yield* runs.sweep;
        yield* automations.setEnabled({ id: other, enabled: false });
        yield* at("2026-12-24T10:00:00.000Z");
        yield* runs.sweep;
        // Turned on again after its time: it counts from now.
        yield* automations.setEnabled({ id: other, enabled: true });
        yield* runs.sweep;
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("notes the starts it skips while a run goes on as one row, and a full queue", () =>
    Effect.gen(function* () {
      const { started, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T00:00:00.000Z");
        const skipping = yield* automationWith({ type: "interval", everyMinutes: 1 });
        yield* runs.sweep;
        yield* running(skipping, 1);
        for (let minute = 1; minute <= 5; minute++) {
          yield* TestClock.adjust("1 minute");
          yield* runs.sweep;
        }
        assert.lengthOf(started, 0);
        assert.deepStrictEqual(yield* events, [{ kind: "skipped", count: 5 }]);

        const sql = yield* SqlClient.SqlClient;
        yield* sql`DELETE FROM workflow_runs`;
        const queueing = yield* automationWith({ type: "interval", everyMinutes: 1 }, "queue");
        yield* runs.sweep;
        yield* running(queueing, AutomationRuns.QUEUED_AT_MOST + 1);
        yield* TestClock.adjust("1 minute");
        yield* runs.sweep;
        // The skipping one has no run going on any more: it starts.
        assert.lengthOf(started, 1);
        assert.deepStrictEqual(
          (yield* events).map((event) => event.kind),
          ["skipped", "queueFull"],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts nothing while automations are off, and nothing they missed once on", () =>
    Effect.gen(function* () {
      const { started, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const settings = yield* ServerSettings.ServerSettingsService;
        yield* at("2026-12-23T00:00:00.000Z");
        yield* automationWith(daily);
        yield* runs.sweep;
        yield* settings.updateSettings({ automationsEnabled: false });
        yield* at("2026-12-23T08:30:00.000Z");
        yield* runs.sweep;
        yield* settings.updateSettings({ automationsEnabled: true });
        yield* runs.sweep;
        assert.lengthOf(started, 0);
        yield* at("2026-12-24T08:00:10.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(layer));
    }),
  );
});

const opened = (project: string): AutomationGraph["trigger"] => ({
  type: "issueOpened",
  project,
  state: "Triage",
});

/** The tracker's clock ahead of this computer's, then behind: new is told by the tracker. */
const SKEWS = [120_000, -120_000];
const tracked = (local: string, skew: number) =>
  DateTime.formatIso(
    DateTime.makeUnsafe(DateTime.toEpochMillis(DateTime.makeUnsafe(local)) + skew),
  );

describe("new issues and pull requests", () => {
  it.effect.each(SKEWS)(
    "start nothing that came in while off or paused, only what matches (%d)",
    (skew) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          const settings = yield* ServerSettings.ServerSettingsService;
          const arrives = (key: string, local: string, state?: string) =>
            tracker.issues.push(
              issueOf({
                key,
                createdAt: tracked(local, skew),
                ...(state === undefined ? {} : { state }),
              }),
            );
          yield* at("2026-12-23T09:00:00.000Z");
          arrives("1", "2026-12-23T08:00:00.000Z");
          const id = yield* automationWith(opened("project-1"));
          yield* runs.sweep;
          assert.lengthOf(started, 0, "what was there before starts nothing");

          // Automations off: what comes in meanwhile starts nothing once it is back on.
          yield* settings.updateSettings({ automationsEnabled: false });
          yield* runs.sweep;
          yield* at("2026-12-23T09:05:00.000Z");
          arrives("2", "2026-12-23T09:04:00.000Z");
          yield* settings.updateSettings({ automationsEnabled: true });
          yield* runs.sweep;
          assert.lengthOf(started, 0);

          // Paused, then resumed: the same.
          yield* runs.setEnabled({ id, enabled: false });
          yield* at("2026-12-23T09:10:00.000Z");
          arrives("3", "2026-12-23T09:09:00.000Z");
          yield* runs.setEnabled({ id, enabled: true });
          yield* runs.sweep;
          assert.lengthOf(started, 0);

          // On: one in triage starts it, one in the backlog does not, and starts no run either.
          yield* at("2026-12-23T09:12:00.000Z");
          arrives("4", "2026-12-23T09:11:00.000Z");
          arrives("5", "2026-12-23T09:11:30.000Z", "Backlog");
          yield* runs.sweep;
          yield* at("2026-12-23T09:14:00.000Z");
          yield* runs.sweep;
          assert.deepStrictEqual(
            started.map((run) => run.key),
            [`opened:${id}:https://linear.app/atelier/issue/VEL-4`],
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each(SKEWS)("start on two issues that arrive in the same second (%d)", (skew) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(opened("project-1"));
        const second = tracked("2026-12-23T09:00:10.000Z", skew);
        tracker.issues.push(issueOf({ key: "1", createdAt: second }));
        // Read with only the first of the two there.
        yield* runs.sweep;
        tracker.issues.push(issueOf({ key: "2", createdAt: second }));
        tracker.issues.push(issueOf({ key: "3", createdAt: second }));
        yield* at("2026-12-23T09:01:00.000Z");
        yield* runs.sweep;
        assert.deepStrictEqual(
          started.map((run) => run.key.slice(run.key.lastIndexOf("/") + 1)),
          ["VEL-2", "VEL-3"],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each(SKEWS)(
    "start on what arrived before a new version of the same watch (%d)",
    (skew) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          const automations = yield* Automations.Automations;
          yield* at("2026-12-23T09:00:00.000Z");
          const id = yield* automationWith(opened("project-1"));
          yield* runs.sweep;
          yield* at("2026-12-23T09:00:20.000Z");
          tracker.issues.push(
            issueOf({ key: "1", createdAt: tracked("2026-12-23T09:00:15.000Z", skew) }),
          );
          // Renamed and published before the next read.
          const draft = yield* automations.get({ id });
          const changed = yield* automations.updateDraft({
            id,
            revision: draft.draft.revision,
            name: "Tri du matin",
          });
          yield* runs.publish(
            { id, baseVersion: changed.publishedVersion, revision: changed.draft?.revision ?? -1 },
            false,
          );
          yield* at("2026-12-23T09:01:00.000Z");
          yield* runs.sweep;
          assert.deepStrictEqual(
            started.map((run) => run.key),
            [`opened:${id}:https://linear.app/atelier/issue/VEL-1`],
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each([
    { name: "none", others: [] as ReadonlyArray<string> },
    { name: "some", others: ["2026-12-23T08:00:00.000Z"] },
  ])(
    "a service silent when turned on starts nothing it had, then starts what came since (others answered $name)",
    ({ others }) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* at("2026-12-23T09:00:00.000Z");
          others.forEach((createdAt, index) =>
            tracker.issues.push(issueOf({ key: `L${index}`, createdAt, state: "Triage" })),
          );
          // GitHub answers nothing; it already holds an issue from before.
          tracker.muted.add("github");
          tracker.issues.push(
            issueOf({ key: "G1", createdAt: "2026-12-23T08:30:00.000Z", tracker: "github" }),
          );
          const id = yield* automationWith(opened("project-1"));
          yield* runs.sweep;
          // While it is silent, one comes in after the automation was turned on.
          yield* at("2026-12-23T09:05:00.000Z");
          tracker.issues.push(
            issueOf({ key: "G2", createdAt: "2026-12-23T09:03:00.000Z", tracker: "github" }),
          );
          tracker.muted.delete("github");
          yield* at("2026-12-23T09:06:00.000Z");
          yield* runs.sweep;
          assert.deepStrictEqual(
            started.map((run) => run.key),
            [`opened:${id}:https://linear.app/atelier/issue/VEL-G2`],
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("paused then turned on again while a service is silent, starts nothing it had", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.muted.add("github");
        tracker.issues.push(
          issueOf({ key: "G1", createdAt: "2026-12-23T08:30:00.000Z", tracker: "github" }),
        );
        const id = yield* automationWith(opened("project-1"));
        yield* runs.sweep;
        yield* at("2026-12-23T09:10:00.000Z");
        yield* runs.setEnabled({ id, enabled: false });
        // Came in while it was paused: starts nothing either.
        tracker.issues.push(
          issueOf({ key: "G3", createdAt: "2026-12-23T09:12:00.000Z", tracker: "github" }),
        );
        yield* at("2026-12-23T09:30:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* runs.sweep;
        tracker.muted.delete("github");
        yield* at("2026-12-23T09:31:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { name: "down, starts what came during it once back", silent: "muted", starts: ["L1", "G2"] },
    { name: "never connected, lets the marker go on", silent: "disconnected", starts: ["L1"] },
  ] as const)("a service $name", ({ silent, starts }) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker[silent].add("github");
        yield* automationWith(opened("project-1"));
        yield* runs.sweep;
        tracker.issues.push(
          issueOf({ key: "G2", createdAt: "2026-12-23T09:10:00.000Z", tracker: "github" }),
        );
        yield* at("2026-12-23T09:31:00.000Z");
        tracker.issues.push(issueOf({ key: "L1", createdAt: "2026-12-23T09:30:00.000Z" }));
        yield* runs.sweep;
        tracker[silent].delete("github");
        yield* at("2026-12-23T10:00:00.000Z");
        yield* runs.sweep;
        yield* at("2026-12-23T10:01:00.000Z");
        yield* runs.sweep;
        assert.deepStrictEqual(
          started.map((run) => run.key.slice(run.key.lastIndexOf("-") + 1)),
          [...starts],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("looked at while a service is down, are not looked at again", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"), "skip");
        yield* runs.sweep;
        tracker.muted.add("github");
        const backlog = issueOf({
          key: "2",
          createdAt: "2026-12-23T09:00:40.000Z",
          state: "Backlog",
        });
        tracker.issues.push(issueOf({ key: "1", createdAt: "2026-12-23T09:00:30.000Z" }), backlog);
        // One is turned down by the run going on, the other is not in the state asked for.
        yield* running(id, 1);
        yield* at("2026-12-23T09:01:00.000Z");
        yield* runs.sweep;
        yield* sql`DELETE FROM workflow_runs`;
        tracker.issues[1] = issueOf({ key: "2", createdAt: backlog.createdAt });
        yield* at("2026-12-23T09:02:00.000Z");
        yield* runs.sweep;
        tracker.muted.delete("github");
        yield* at("2026-12-23T09:03:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 0);
        assert.deepStrictEqual(yield* events, [
          { kind: "missed", count: 1 },
          { kind: "skipped", count: 1 },
          { kind: "recovered", count: 1 },
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("say once per outage, in each automation's history, that a service is down", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const onNew = yield* automationWith(opened("project-1"));
        const onChange = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        const lines = Effect.map(
          sql<{ readonly id: AutomationId; readonly count: number; readonly reason: string }>`
            SELECT automation_id AS id, SUM(count) AS count, reason FROM automation_events
            GROUP BY automation_id, reason ORDER BY MIN(event_id)
          `,
          (rows) => rows.map((row) => ({ ...row })),
        );
        const line = (id: AutomationId, count: number) => ({
          id,
          count,
          reason: "github does not answer for project-1: what it holds starts once it is back.",
        });
        assert.deepStrictEqual(yield* lines, []);

        tracker.muted.add("github");
        yield* sweepFor("2026-12-23T09:10:00.000Z", 5);
        assert.sameDeepMembers(yield* lines, [line(onNew, 1), line(onChange, 1)]);

        tracker.muted.delete("github");
        yield* sweepFor("2026-12-23T09:20:00.000Z", 5);
        tracker.muted.add("github");
        yield* sweepFor("2026-12-23T09:30:00.000Z", 5);
        const back = (id: AutomationId) => ({
          id,
          count: 1,
          reason: "github answers again for project-1: what it held starts now.",
        });
        assert.sameDeepMembers(yield* lines, [
          line(onNew, 2),
          line(onChange, 2),
          back(onNew),
          back(onChange),
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  /** So many GitHub issues, one a second from ten past nine, at the state asked for. */
  const arrivedDuringOutage = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      issueOf({
        key: `G${index}`,
        createdAt: DateTime.formatIso(
          DateTime.makeUnsafe(Date.parse("2026-12-23T09:10:00.000Z") + index * 1000),
        ),
        tracker: "github",
      }),
    );

  describe.each([
    { name: "a new issue", trigger: opened("project-1") },
    {
      name: "an issue that changes",
      trigger: {
        type: "issueChanged",
        project: "project-1",
        change: "state",
        to: "Triage",
      } satisfies AutomationGraph["trigger"],
    },
  ])("a service back with several pages, for $name", ({ trigger }) => {
    // The newest one is where a change trigger starts from: the other is older than its marker.
    const before = ["2026-12-21T08:00:00.000Z", "2026-12-22T08:00:00.000Z"].map(
      (createdAt, index) => issueOf({ key: `L${index}`, createdAt }),
    );
    it.effect.each([
      { name: "none", old: false, others: 0 },
      { name: "some older than the marker", old: true, others: 0 },
      { name: "one of its own to start too", old: true, others: 1 },
    ])("starts all it held, the other service having $name", ({ old, others }) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* at("2026-12-23T09:00:00.000Z");
          if (old) tracker.issues.push(...before);
          yield* automationWith(trigger);
          yield* runs.sweep;
          tracker.muted.add("github");
          tracker.issues.push(
            ...arrivedDuringOutage(150),
            ...(others > 0 ? [issueOf({ key: "L2", createdAt: "2026-12-23T09:11:00.000Z" })] : []),
          );
          yield* at("2026-12-23T09:20:00.000Z");
          yield* runs.sweep;
          tracker.muted.delete("github");
          tracker.listings.length = 0;
          for (const minute of ["30", "31", "32"]) {
            yield* at(`2026-12-23T09:${minute}:00.000Z`);
            yield* runs.sweep;
          }
          const fromGitHub = started.filter((run) => run.key.includes("VEL-G"));
          assert.lengthOf(new Set(fromGitHub.map((run) => run.key)), 150);
          assert.lengthOf(started, 150 + others);
          // Two pages for the read that catches up, then at most two for each of the others.
          assert.isAtMost(tracker.listings.length, 6);
          assert.deepStrictEqual(
            (yield* events).filter((event) => event.kind === "missed"),
            [{ kind: "missed", count: 1 }],
          );
        }).pipe(Effect.provide(layer));
      }),
    );

    it.effect("reads a thousand at most, and says the older ones start nothing", () =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          const sql = yield* SqlClient.SqlClient;
          yield* at("2026-12-23T09:00:00.000Z");
          tracker.issues.push(...before);
          yield* automationWith(trigger);
          yield* runs.sweep;
          tracker.issues.push(...arrivedDuringOutage(1100));
          tracker.listings.length = 0;
          yield* at("2026-12-23T09:30:00.000Z");
          yield* runs.sweep;
          assert.lengthOf(started, 1000);
          assert.lengthOf(tracker.listings, 10);
          const missed = yield* sql<{ readonly reason: string }>`
            SELECT reason FROM automation_events WHERE kind = 'missed'
          `;
          assert.lengthOf(missed, 1);
          assert.match(missed[0]?.reason ?? "", /^Only the (newest )?1000 issues/);
        }).pipe(Effect.provide(layer));
      }),
    );

    it.effect("cut between two pages, asks once, then starts the rest once it is back", () =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* at("2026-12-23T09:00:00.000Z");
          tracker.issues.push(...before);
          yield* automationWith(trigger);
          yield* runs.sweep;
          tracker.issues.push(...arrivedDuringOutage(150));
          tracker.failsPastFirst.add("github");
          tracker.listings.length = 0;
          yield* at("2026-12-23T09:30:00.000Z");
          yield* runs.sweep;
          assert.lengthOf(started, 100);
          assert.lengthOf(tracker.listings, 2);
          tracker.failsPastFirst.delete("github");
          yield* at("2026-12-23T09:31:00.000Z");
          yield* runs.sweep;
          assert.lengthOf(started, 150);
        }).pipe(Effect.provide(layer));
      }),
    );
  });

  it.effect("read a busy project one page at a time, and start nothing old", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        // 1,500 issues, every one of them changed in the last minute.
        for (let index = 0; index < 1500; index++) {
          tracker.issues.push(
            issueOf({
              key: String(index),
              createdAt: DateTime.formatIso(
                DateTime.makeUnsafe(Date.parse("2026-01-01T00:00:00.000Z") + index * 60_000),
              ),
              updatedAt: "2026-12-23T08:59:30.000Z",
            }),
          );
        }
        yield* automationWith(opened("project-1"));
        for (let minute = 0; minute <= 10; minute++) {
          yield* TestClock.setTime(
            DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-23T09:00:00.000Z")) +
              minute * 60_000,
          );
          yield* runs.sweep;
        }
        assert.lengthOf(started, 0);
        assert.lengthOf(tracker.listings, 11, "one page a read");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("say when a first read fails, and that it does not watch until one works", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const created = yield* automations.create({
          name: "Tri",
          graph: {
            trigger: opened("project-1"),
            steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Nouvelle" }] }],
            links: [{ from: "trigger", to: "tell" }],
          },
        });
        yield* runs.publish({ id: created.id, baseVersion: null, revision: 0 }, false);
        tracker.failing.reads = "The Linear account was disconnected.";
        yield* runs.setEnabled({ id: created.id, enabled: true });
        const watching = Effect.map(automations.list, (list) => list.automations[0]?.watching);
        assert.isFalse(yield* watching);
        const noted = yield* sql<{ readonly kind: string }>`SELECT kind FROM automation_events`;
        assert.deepStrictEqual(noted, [{ kind: "missed" }]);

        tracker.failing.reads = null;
        yield* runs.sweep;
        assert.isTrue(yield* watching);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("refuse to publish a trigger on new items a service cannot list by creation", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        tracker.can.pullRequestsByCreation = false;
        const created = yield* automations.create({
          name: "Relecture des PR",
          graph: {
            trigger: { type: "pullRequestOpened", project: "project-1" },
            steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Nouvelle PR" }] }],
            links: [{ from: "trigger", to: "tell" }],
          },
        });
        const refused = yield* Effect.flip(
          runs.publish({ id: created.id, baseVersion: null, revision: 0 }, false),
        );
        assert.strictEqual(refused._tag, "AutomationGraphError");
        assert.deepStrictEqual(
          refused._tag === "AutomationGraphError" ? refused.problems.map((p) => p.message) : [],
          ["Yunoo cannot watch new pull requests on git.example.com yet."],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("read each project once a minute for all who watch it, a few at a time", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        // Two on the same project, and seven more projects.
        yield* automationWith(opened("project-1"));
        yield* automationWith(opened("project-1"));
        for (let project = 2; project <= 8; project++) {
          yield* automationWith(opened(`project-${project}`));
        }
        // Just started, as after a restart: six projects now, the others on the next sweep.
        yield* runs.sweep;
        assert.lengthOf(tracker.listings, 6);
        yield* at("2026-12-23T09:00:30.000Z");
        yield* runs.sweep;
        assert.lengthOf(tracker.listings, 8);
        assert.lengthOf(new Set(tracker.listings), 8, "one read per project");
        // Within the minute, nothing is read again.
        yield* at("2026-12-23T09:00:50.000Z");
        yield* runs.sweep;
        assert.lengthOf(tracker.listings, 8);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("never start on what an automation created or is creating, and say so once", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const inbox = yield* AutomationInbox.AutomationInbox;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* runs.sweep;
        // One a run created and claimed, one a run is creating and has not claimed yet.
        const made = issueOf({ key: "9", createdAt: "2026-12-23T09:00:30.000Z" });
        const making = issueOf({
          key: "10",
          createdAt: "2026-12-23T09:00:40.000Z",
          title: "Suivi",
        });
        tracker.issues.push(made, making);
        for (const [runId, title] of [
          ["run-1", made.title],
          ["run-2", "Suivi"],
        ] as const) {
          yield* inbox.intend({
            runId,
            step: "file",
            automationId: id,
            intent: {
              kind: "issueCreate",
              target: "project-1",
              body: title,
              after: null,
              afterAt: null,
            },
          });
        }
        yield* inbox.claim("run-1", "file", made.url, null);
        // The second's run is still open, and its step tried once to write.
        yield* sql`
          INSERT INTO workflow_runs (
            run_id, workflow, version, engine_tag, idempotency_key, title, status,
            started_at, updated_at
          ) VALUES (
            'run-2', ${Automations.workflowName(id)}, 1, 'tag', 'run-2', 'held', 'paused',
            '2026-12-23T09:00:35.000Z', '2026-12-23T09:00:35.000Z'
          )
        `;
        yield* inbox.attempt("run-2", "file");
        yield* inbox.sent("run-2", "file");
        for (const minute of ["01", "02", "03"]) {
          yield* at(`2026-12-23T09:${minute}:00.000Z`);
          yield* runs.sweep;
        }
        assert.lengthOf(started, 0);
        const noted = yield* sql<{ readonly kind: string; readonly count: number }>`
          SELECT kind, count FROM automation_events
        `;
        assert.deepStrictEqual(noted, [
          { kind: "skipped", count: 1 },
          { kind: "skipped", count: 1 },
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { count: 99, others: 0, missed: [] },
    { count: 99, others: 1, missed: [] },
    { count: 150, others: 0, missed: ["Only the newest 100 pull requests of project-1 were read"] },
    // Another repository's old one says nothing of what this one still holds, and is not counted.
    { count: 150, others: 1, missed: ["Only the newest 100 pull requests of project-1 were read"] },
  ])(
    "say when more new pull requests came in than one page holds ($count, $others)",
    ({ count, others, missed }) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          const sql = yield* SqlClient.SqlClient;
          yield* at("2026-12-23T09:00:00.000Z");
          yield* automationWith({ type: "pullRequestOpened", project: "project-1" });
          yield* runs.sweep;
          for (let number = 1; number <= others; number++) {
            tracker.pullRequests.push(
              pullRequestOf({
                number,
                createdAt: "2026-12-22T08:00:00.000Z",
                repository: "acme/api",
              }),
            );
          }
          for (let number = 1; number <= count; number++) {
            tracker.pullRequests.push(
              pullRequestOf({
                number,
                createdAt: DateTime.formatIso(
                  DateTime.makeUnsafe(Date.parse("2026-12-23T09:00:10.000Z") + number * 100),
                ),
              }),
            );
          }
          yield* at("2026-12-23T09:01:00.000Z");
          yield* runs.sweep;
          assert.lengthOf(started, Math.min(count, 100));
          const noted = yield* sql<{ readonly reason: string }>`
          SELECT reason FROM automation_events WHERE kind = 'missed'
        `;
          assert.deepStrictEqual(
            noted.map((row) => row.reason.slice(0, row.reason.indexOf(":"))),
            missed,
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "let a stalled step hide its issue only about when it tried, and forget what is old",
    () =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          const inbox = yield* AutomationInbox.AutomationInbox;
          const sql = yield* SqlClient.SqlClient;
          yield* at("2026-12-23T09:00:00.000Z");
          const id = yield* automationWith(opened("project-1"));
          yield* runs.sweep;
          // A run paused at 09:00 after it tried to file "Suivi".
          yield* sql`
          INSERT INTO workflow_runs (
            run_id, workflow, version, engine_tag, idempotency_key, title, status,
            started_at, updated_at
          ) VALUES (
            'run-2', ${Automations.workflowName(id)}, 1, 'tag', 'run-2', 'held', 'paused',
            '2026-12-23T09:00:00.000Z', '2026-12-23T09:00:00.000Z'
          )
        `;
          yield* inbox.intend({
            runId: "run-2",
            step: "file",
            automationId: id,
            intent: {
              kind: "issueCreate",
              target: "project-1",
              body: "Suivi",
              after: null,
              afterAt: null,
            },
          });
          yield* inbox.attempt("run-2", "file");
          yield* inbox.sent("run-2", "file");
          // Hours later, someone files an issue of that title: it is new.
          yield* at("2026-12-23T12:00:00.000Z");
          tracker.issues.push(
            issueOf({ key: "5", createdAt: "2026-12-23T11:59:00.000Z", title: "Suivi" }),
          );
          yield* runs.sweep;
          assert.lengthOf(started, 1);

          // What a workflow made a month and more ago is let go.
          yield* inbox.made("https://linear.app/atelier/issue/VEL-1");
          yield* at("2027-02-01T12:00:00.000Z");
          yield* runs.sweep;
          assert.lengthOf(yield* sql`SELECT url FROM automation_made`, 0);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("start on a pull request opened in the project", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith({ type: "pullRequestOpened", project: "project-1" });
        yield* runs.sweep;
        tracker.pullRequests.push(
          pullRequestOf({ number: 7, createdAt: "2026-12-23T09:00:30.000Z" }),
        );
        yield* at("2026-12-23T09:01:00.000Z");
        yield* runs.sweep;
        assert.deepStrictEqual(
          started.map((run) => run.key),
          [`opened:${id}:https://github.com/acme/web/pull/7`],
        );
      }).pipe(Effect.provide(layer));
    }),
  );
});

const changedTo = (to: string, project = "project-1"): AutomationGraph["trigger"] => ({
  type: "issueChanged",
  project,
  change: "state",
  to,
});

/** Every half minute from `from`, `minutes` long, sweeping each time. */
const sweepFor = (from: string, minutes: number) =>
  Effect.gen(function* () {
    const runs = yield* AutomationRuns.AutomationRuns;
    for (let tick = 0; tick <= minutes * 2; tick++) {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(from)) + tick * 30_000);
      yield* runs.sweep;
    }
  });

const moved = (key: string, createdAt: string, updatedAt: string, state = "Triage") =>
  issueOf({ key, createdAt, updatedAt, state });

describe("an issue that changes", () => {
  it.effect("starts once it moves to the state, and not on the issues already there", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        // Fifty issues already in triage when it is turned on.
        for (let index = 0; index < 50; index++) {
          tracker.issues.push(
            issueOf({ key: String(index), createdAt: "2026-12-23T08:30:00.000Z" }),
          );
        }
        const id = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.issues.push(
          issueOf({ key: "100", createdAt: "2026-12-23T09:01:20.000Z", state: "Backlog" }),
        );
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.lengthOf(started, 0);
        // Backlog, then triage: once.
        tracker.issues[50] = moved("100", "2026-12-23T09:01:20.000Z", "2026-12-23T09:03:30.000Z");
        yield* sweepFor("2026-12-23T09:04:00.000Z", 3);
        assert.deepStrictEqual(
          started.map((run) => run.key),
          [`changed:${id}:https://linear.app/atelier/issue/VEL-100:2026-12-23T09:03:30.000Z`],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts nothing a silent service had in the state, once it answers again", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        // GitHub answers nothing when it is turned on; it already has an issue in triage.
        tracker.muted.add("github");
        tracker.issues.push(
          issueOf({ key: "G1", createdAt: "2026-12-23T08:30:00.000Z", tracker: "github" }),
        );
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.muted.delete("github");
        yield* sweepFor("2026-12-23T09:02:00.000Z", 2);
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { name: "down", silent: "muted", starts: ["L1", "G1", "G2"] },
    { name: "never connected", silent: "disconnected", starts: ["L1"] },
  ] as const)(
    "starts once on what changed on a service $name only if it was down",
    ({ silent, starts }) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const before = "2026-12-22T00:00:00.000Z";
          const onGitHub = (key: string, updatedAt: string, state: string) =>
            issueOf({ key, createdAt: before, updatedAt, state, tracker: "github" });
          yield* at("2026-12-23T09:00:00.000Z");
          if (silent === "disconnected") tracker.disconnected.add("github");
          tracker.issues.push(
            onGitHub("G1", before, "Backlog"),
            onGitHub("G2", before, "Backlog"),
            moved("L1", before, before, "Backlog"),
          );
          yield* automationWith(changedTo("Triage"));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          tracker[silent].add("github");
          tracker.issues[0] = onGitHub("G1", "2026-12-23T09:10:00.000Z", "Triage");
          tracker.issues[1] = onGitHub("G2", "2026-12-23T09:20:00.000Z", "Triage");
          yield* sweepFor("2026-12-23T09:21:00.000Z", 1);
          tracker.issues[2] = moved("L1", before, "2026-12-23T09:30:00.000Z");
          yield* sweepFor("2026-12-23T09:31:00.000Z", 3);
          tracker[silent].delete("github");
          yield* sweepFor("2026-12-23T10:00:00.000Z", 3);
          assert.deepStrictEqual(
            started.map((run) => /VEL-(\w+)/.exec(run.key)?.[1]),
            [...starts],
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("starts on an issue created during an outage that began before it was on", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.muted.add("github");
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.issues.push(
          issueOf({ key: "G2", createdAt: "2026-12-23T09:10:00.000Z", tracker: "github" }),
          issueOf({ key: "L1", createdAt: "2026-12-23T09:30:00.000Z" }),
        );
        yield* sweepFor("2026-12-23T09:31:00.000Z", 1);
        tracker.muted.delete("github");
        yield* sweepFor("2026-12-23T10:00:00.000Z", 2);
        assert.deepStrictEqual(
          started.map((run) => /VEL-(\w+)/.exec(run.key)?.[1]),
          ["L1", "G2"],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts on nothing an automation changes while a service is down", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        const before = "2026-12-22T00:00:00.000Z";
        yield* at("2026-12-23T09:00:00.000Z");
        const issue = moved("1", before, before, "Backlog");
        tracker.issues.push(issue);
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.muted.add("github");
        tracker.issues[0] = moved("1", before, "2026-12-23T09:02:00.000Z", "Backlog");
        yield* sweepFor("2026-12-23T09:03:00.000Z", 1);
        // Noted before it writes, and the project is read in between.
        yield* inbox.noteChange(
          issue.url,
          "state",
          AutomationInbox.changeValue("state", "Triage", true, issue.tracker),
        );
        yield* sweepFor("2026-12-23T09:05:00.000Z", 1);
        tracker.issues[0] = moved("1", before, "2026-12-23T09:06:10.000Z");
        yield* sweepFor("2026-12-23T09:07:00.000Z", 1);
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts on an old issue from the far end of a big project once it moves", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        for (let index = 0; index < 1500; index++) {
          tracker.issues.push(
            issueOf({
              key: String(index),
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-12-23T08:59:00.000Z",
              state: index % 10 === 0 ? "Triage" : "Backlog",
            }),
          );
        }
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        // The oldest of all, never in a first page, moves to triage.
        tracker.issues[1499] = moved(
          "1499",
          "2026-01-01T00:00:00.000Z",
          "2026-12-23T09:01:40.000Z",
        );
        yield* sweepFor("2026-12-23T09:02:00.000Z", 2);
        assert.deepStrictEqual(
          started.map((run) => run.key.split(":")[3]),
          ["//linear.app/atelier/issue/VEL-1499"],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts again on a change whose start failed once", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(
          issueOf({ key: "1", createdAt: "2026-12-22T00:00:00.000Z", state: "Backlog" }),
        );
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.issues[0] = moved("1", "2026-12-22T00:00:00.000Z", "2026-12-23T09:01:30.000Z");
        failing.starts = 1;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 3);
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts on nothing an automation changed, and again once a person does it", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const issue = issueOf({
          key: "1",
          createdAt: "2026-12-22T00:00:00.000Z",
          state: "Backlog",
        });
        tracker.issues.push(issue);
        tracker.can.labels = ["bug"];
        yield* automationWith({
          type: "issueChanged",
          project: "project-1",
          change: "label",
          to: "bug",
        });
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        // Another automation puts the label: noted before it writes.
        yield* inbox.noteChange(issue.url, "label", "bug");
        const labelled = (labels: ReadonlyArray<string>, updatedAt: string) => ({
          ...issue,
          labels: labels.map((name) => ({ name, color: null })),
          updatedAt,
        });
        tracker.issues[0] = labelled(["bug"], "2026-12-23T09:01:30.000Z");
        yield* sweepFor("2026-12-23T09:02:00.000Z", 2);
        assert.lengthOf(started, 0);
        const noted = yield* sql<{ readonly reason: string }>`SELECT reason FROM automation_events`;
        assert.include(noted[0]?.reason ?? "", "An automation made the change");
        // A person takes it off, then puts it back.
        tracker.issues[0] = labelled([], "2026-12-23T09:04:30.000Z");
        yield* sweepFor("2026-12-23T09:05:00.000Z", 1);
        tracker.issues[0] = labelled(["bug"], "2026-12-23T09:06:30.000Z");
        yield* sweepFor("2026-12-23T09:07:00.000Z", 2);
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { answer: "still unknown", retried: false },
    { answer: "looked for by a next try", retried: true },
  ])("a person's change starts it within the hour of a lost one, $answer", ({ retried }) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        const issue = issueOf({
          key: "1",
          createdAt: "2026-12-22T00:00:00.000Z",
          state: "Backlog",
        });
        tracker.issues.push(issue);
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        const value = AutomationInbox.changeValue("state", issue.state, true, "linear");
        const triage = AutomationInbox.changeValue(
          "state",
          { name: "Triage", category: "open" },
          true,
          "linear",
        );
        assert.notStrictEqual(value, triage);
        // Sent, and no answer came: it never reached the tracker, as the next looks show.
        yield* at("2026-12-23T09:01:30.000Z");
        yield* inbox.noteChange(issue.url, "state", triage);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 4);
        assert.lengthOf(started, 0);
        tracker.issues[0] = moved("1", "2026-12-22T00:00:00.000Z", "2026-12-23T09:20:10.000Z");
        yield* at("2026-12-23T09:20:20.000Z");
        // The step finds the state it wanted, and takes nothing of who put it there.
        if (retried) yield* inbox.foundChange(issue.url, "state", [triage]);
        yield* sweepFor("2026-12-23T09:21:00.000Z", 2);
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { others: "nothing else is read", isAlone: true },
    { others: "the project's other service is read", isAlone: false },
  ])(
    "a lost change that shows in the next look, however late, starts nothing: $others",
    ({ isAlone }) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const inbox = yield* AutomationInbox.AutomationInbox;
          yield* at("2026-12-23T09:00:00.000Z");
          const issue = issueOf({
            key: "1",
            createdAt: "2026-12-22T00:00:00.000Z",
            state: "Backlog",
          });
          tracker.issues.push(issue);
          if (!isAlone) {
            tracker.issues.push(
              issueOf({
                key: "2",
                createdAt: "2026-12-22T00:00:00.000Z",
                state: "Backlog",
                tracker: "github",
              }),
            );
          }
          yield* automationWith(changedTo("Triage"));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          const triage = AutomationInbox.changeValue(
            "state",
            { name: "Triage", category: "open" },
            true,
            "linear",
          );
          yield* at("2026-12-23T09:01:30.000Z");
          yield* inbox.noteChange(issue.url, "state", triage);
          // The tracker is cut off for a while, and someone comments before it is read again.
          if (isAlone) {
            tracker.failing.reads = "Down.";
            tracker.failing.trouble = "unavailable";
          } else tracker.muted.add("linear");
          yield* sweepFor("2026-12-23T09:02:00.000Z", 4);
          tracker.failing.reads = null;
          tracker.muted.clear();
          tracker.issues[0] = moved("1", "2026-12-22T00:00:00.000Z", "2026-12-23T09:20:10.000Z");
          yield* sweepFor("2026-12-23T09:21:00.000Z", 8);
          assert.lengthOf(started, 0);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("says a state gone from the tracker, and refuses to publish one it never had", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.can.states = ["Backlog", "Todo"];
        // The states are read again once those kept five minutes are old.
        yield* sweepFor("2026-12-23T09:02:00.000Z", 5);
        const [item] = (yield* inbox.list.pipe(Stream.take(1), Stream.runCollect))[0]!.items;
        assert.deepStrictEqual(item?.kind === "failure" ? [item.trouble, item.gone] : [], [
          "missingState",
          "Triage",
        ]);
        const created = yield* automations.create({
          name: "Tri",
          graph: {
            trigger: changedTo("Triage"),
            steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Oui" }] }],
            links: [{ from: "trigger", to: "tell" }],
          },
        });
        const refused = yield* Effect.flip(
          runs.publish({ id: created.id, baseVersion: null, revision: 0 }, false),
        );
        assert.deepStrictEqual(
          refused._tag === "AutomationGraphError" ? refused.problems.map((p) => p.message) : [],
          ['The state "Triage" does not exist in project-1.'],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("says a label gone, and starts none of its issues once it is back", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.can.labels = ["bug", "feature"];
        const labelled = (label: string, updatedAt: string) =>
          ["1", "2", "3"].map((key) =>
            issueOf({ key, createdAt: "2026-12-20T00:00:00.000Z", updatedAt, labels: [label] }),
          );
        tracker.issues.push(...labelled("bug", "2026-12-20T00:00:00.000Z"));
        yield* automationWith({
          type: "issueChanged",
          project: "project-1",
          change: "label",
          to: "bug",
        });
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        // Renamed in the tracker: every issue that carried it carries the new name.
        tracker.can.labels = ["defect", "feature"];
        tracker.issues.splice(0, 3, ...labelled("defect", "2026-12-23T09:01:30.000Z"));
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        const items = inbox.list.pipe(
          Stream.take(1),
          Stream.runCollect,
          Effect.map((lists) => lists[0]!.items),
        );
        const [item] = yield* items;
        assert.deepStrictEqual(item?.kind === "failure" ? [item.trouble, item.gone] : [], [
          "missingLabel",
          "bug",
        ]);
        // Named back: the three issues carry it again, as they did when it was turned on.
        tracker.can.labels = ["bug", "feature"];
        tracker.issues.splice(0, 3, ...labelled("bug", "2026-12-23T09:03:30.000Z"));
        // Back once the labels kept five minutes are read again.
        yield* sweepFor("2026-12-23T09:04:00.000Z", 6);
        assert.lengthOf(started, 0);
        assert.isNotNull((yield* items)[0]?.doneAt ?? null, "it goes by itself once it is back");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts the next item while one that failed waits, then starts that one", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(
          moved("1", "2026-12-20T00:00:00.000Z", "2026-12-20T00:00:00.000Z", "Backlog"),
          moved("2", "2026-12-20T00:00:00.000Z", "2026-12-20T00:00:00.000Z", "Backlog"),
        );
        const id = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.issues[0] = moved("1", "2026-12-20T00:00:00.000Z", "2026-12-23T09:01:10.000Z");
        tracker.issues[1] = moved("2", "2026-12-20T00:00:00.000Z", "2026-12-23T09:01:20.000Z");
        failing.starts = 1;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 2);
        const key = (issue: string, at: string) =>
          `changed:${id}:https://linear.app/atelier/issue/VEL-${issue}:${at}`;
        assert.deepStrictEqual(
          started.map((run) => run.key),
          [key("2", "2026-12-23T09:01:20.000Z"), key("1", "2026-12-23T09:01:10.000Z")],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("drops a start waiting to be tried again once a new version no longer matches it", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(
          moved("1", "2026-12-20T00:00:00.000Z", "2026-12-20T00:00:00.000Z", "Backlog"),
        );
        const id = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.issues[0] = moved("1", "2026-12-20T00:00:00.000Z", "2026-12-23T09:01:10.000Z");
        failing.starts = 1;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 0);
        assert.lengthOf(yield* sql`SELECT 1 FROM automation_retries`, 1);
        // Published again, it now waits for Todo: the issue in triage starts nothing.
        const current = yield* automations.get({ id });
        yield* automations.updateDraft({
          id,
          revision: current.draft.revision,
          graph: { ...current.draft.graph, trigger: changedTo("Todo") },
        });
        const draft = yield* automations.get({ id });
        yield* automations.publish({
          id,
          baseVersion: draft.publishedVersion,
          revision: draft.draft.revision,
        });
        yield* sweepFor("2026-12-23T09:03:00.000Z", 1);
        assert.lengthOf(started, 0);
        assert.lengthOf(yield* sql`SELECT 1 FROM automation_retries`, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("gives up a start only after it is turned down for an hour, and says so", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(
          moved("1", "2026-12-20T00:00:00.000Z", "2026-12-20T00:00:00.000Z", "Backlog"),
        );
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.issues[0] = moved("1", "2026-12-20T00:00:00.000Z", "2026-12-23T09:01:10.000Z");
        failing.refused = 1_000;
        // Turned down for three minutes: still waiting, nothing lost.
        yield* sweepFor("2026-12-23T09:02:00.000Z", 3);
        assert.lengthOf(yield* sql`SELECT 1 FROM automation_retries`, 1);
        yield* sweepFor("2026-12-23T09:05:00.000Z", 60);
        assert.lengthOf(started, 0);
        assert.lengthOf(yield* sql`SELECT 1 FROM automation_retries`, 0);
        const noted = yield* sql<{ readonly reason: string }>`SELECT reason FROM automation_events`;
        assert.isTrue(
          noted.some((row) =>
            row.reason.startsWith(
              "It could not start on https://linear.app/atelier/issue/VEL-1 for an hour",
            ),
          ),
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each(["starts", "unregistered"] as const)(
    "loses nothing to an engine that fails for more than an hour (%s), and says so once",
    (how) =>
      Effect.gen(function* () {
        const { started, failing, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const sql = yield* SqlClient.SqlClient;
          yield* at("2026-12-23T09:00:00.000Z");
          yield* automationWith(opened("project-1"));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          if (how === "starts") failing.starts = 1_000;
          else failing.unregistered = true;
          for (const key of ["1", "2"]) {
            tracker.issues.push(issueOf({ key, createdAt: `2026-12-23T09:01:0${key}.000Z` }));
          }
          yield* sweepFor("2026-12-23T09:02:00.000Z", 90);
          assert.lengthOf(started, 0);
          // Back, it turns the first down once, then fails once more.
          failing.unregistered = false;
          failing.refused = 1;
          failing.starts = 1;
          yield* sweepFor("2026-12-23T10:33:00.000Z", 5);
          assert.deepStrictEqual(startedOn(started).toSorted(byNumber), [1, 2]);
          assert.lengthOf(yield* sql`SELECT 1 FROM automation_retries`, 0);
          assert.deepStrictEqual(yield* events, [{ kind: "missed", count: 1 }]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("starts on what came while no engine had its version, however long, and says so", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        failing.unregistered = true;
        for (const key of ["1", "2"]) {
          tracker.issues.push(issueOf({ key, createdAt: `2026-12-23T09:01:0${key}.000Z` }));
        }
        yield* sweepFor("2026-12-23T09:02:00.000Z", 90);
        assert.lengthOf(started, 0);
        const told = yield* sql<{
          readonly reason: string;
          readonly code: string;
          readonly count: number;
        }>`
          SELECT reason, json_extract(about_json, '$.code') AS code, count FROM automation_events
        `;
        assert.deepStrictEqual(
          told.map((row) => [row.reason.includes("cannot run for now"), row.code, row.count]),
          [[true, "stillFailing", 1]],
        );
        failing.unregistered = false;
        yield* sweepFor("2026-12-23T10:33:00.000Z", 1);
        assert.lengthOf(started, 2);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("says an approval is answered only when it is, and takes one a restart held up", () =>
    Effect.gen(function* () {
      const { asked, health, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        const automationId = yield* automationWith(daily);
        yield* running(automationId, 1);
        yield* inbox.put({
          automationId,
          runId: "held-0",
          step: "ok",
          entry: {
            kind: "approval",
            question: "On continue ?",
            approveLabel: "Oui",
            refuseLabel: "Non",
            deadline: null,
          },
        });
        const answered = runs.answer(
          { id: "held-0:ok", approve: true },
          { label: "test", sessionId: "s" },
        );
        const answer = Effect.result(answered);
        const errorOf = (result: Effect.Success<typeof answer>) =>
          result._tag === "Failure" ? result.failure._tag : "taken";
        const waited = (seconds: number) =>
          Effect.gen(function* () {
            const answering = yield* Effect.forkChild(answer);
            yield* TestClock.adjust(`${seconds} seconds`);
            return errorOf(yield* Fiber.join(answering));
          });
        asked.at = "stopped";
        assert.strictEqual(errorOf(yield* answer), "AutomationRunError");
        asked.at = "soon";
        assert.strictEqual(yield* waited(10), "AutomationRunError");
        asked.at = "retired";
        assert.strictEqual(yield* waited(10), "AutomationRunError");
        // Set aside, its engine would take the answer and do nothing with it: said at once.
        asked.at = "open";
        const { workflow, version } = heldRun;
        const tag = `${workflow}@${version}`;
        health.aside.set(tag, "unreadable");
        const stuck = yield* Effect.flip(
          runs.answer({ id: "held-0:ok", approve: true }, { label: "test", sessionId: "s" }),
        );
        assert.deepInclude(stuck, { _tag: "AutomationRunError", code: "cannotGoOn" });
        health.aside.delete(tag);
        // Not known, and what runs could not be read: it may only not be loaded yet.
        const codeOf = Effect.map(Effect.flip(answered), (error) =>
          "code" in error ? error.code : error._tag,
        );
        const codeAfter = Effect.gen(function* () {
          const answering = yield* Effect.forkChild(codeOf);
          yield* TestClock.adjust("10 seconds");
          return yield* Fiber.join(answering);
        });
        asked.at = "retired";
        assert.strictEqual(yield* codeAfter, "cannotGoOn");
        health.unread = true;
        assert.strictEqual(yield* codeAfter, "notLoadedYet");
        health.unread = false;
        // The version went between the look and the answer: said as when it is seen first.
        asked.at = "open";
        asked.held = false;
        assert.strictEqual(yield* codeOf, "cannotGoOn");
        asked.held = true;
        assert.strictEqual(yield* codeOf, "notLoadedYet");
        delete asked.held;
        asked.at = "soon";
        assert.deepStrictEqual(asked.answers, []);
        const held = yield* Effect.forkChild(answer);
        yield* TestClock.adjust("1 second");
        asked.at = "open";
        yield* TestClock.adjust("1 second");
        assert.strictEqual(errorOf(yield* Fiber.join(held)), "taken");
        assert.deepStrictEqual(asked.answers, ["ok"]);
        // Another screen answered between the look and the answer: said as when it is seen first.
        const messageOf = Effect.map(answer, (result) =>
          result._tag === "Failure" ? result.failure.message : "taken",
        );
        asked.refusal = Workflows.ANSWERED_ALREADY;
        assert.include(yield* messageOf, "It is kept");
        asked.refusal = "This question is closed, so the answer was not taken.";
        assert.include(yield* messageOf, "Answer in a moment");
        // Taken, and its run cannot go on yet: it is not to be given again.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO workflow_waits (
            run_id, name, workflow, token, schema_json, opened_at, signalled_at
          ) VALUES (
            'held-0', 'ok', 'w', 't', '{}', '2026-12-23T09:00:00.000Z', '2026-12-23T09:01:00.000Z'
          )
        `;
        asked.at = "soon";
        const again = yield* Effect.forkChild(
          Effect.flip(
            runs.answer({ id: "held-0:ok", approve: true }, { label: "test", sessionId: "s" }),
          ),
        );
        yield* TestClock.adjust("10 seconds");
        assert.include((yield* Fiber.join(again)).message, "It is kept");
        yield* inbox.close("held-0", "ok", "approved");
        assert.strictEqual(errorOf(yield* answer), "AutomationAnswerClosedError");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("names on the failure item only the automations still waiting", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        const first = yield* automationWith(changedTo("Triage"));
        const second = yield* automationWith(opened("project-2"));
        const draft = yield* automations.get({ id: second });
        yield* automations.updateDraft({
          id: second,
          revision: draft.draft.revision,
          name: "Nouvelles issues",
        });
        const failure = (id: AutomationId, name: string) => ({
          account: "linear.app",
          service: "linear",
          trouble: "disconnected",
          items: "issues",
          project: "atelier",
          automations: [{ id, name }],
          at: "2026-12-23T09:00:00.000Z",
        });
        yield* inbox.watchFailed(failure(first, "Point du lundi"));
        yield* inbox.watchFailed(failure(second, "Nouvelles issues"));
        yield* inbox.watchRecovered([first]);
        const [item] = (yield* inbox.list.pipe(Stream.take(1), Stream.runCollect))[0]!.items;
        assert.deepStrictEqual(item?.kind === "failure" ? item.automations : [], [
          "Nouvelles issues",
        ]);
        assert.isNull(item?.doneAt ?? null);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("says once, for every automation of an account, when it cannot read, then clears", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(changedTo("Triage"));
        const second = yield* automationWith(opened("project-1"));
        const draft = yield* automations.get({ id: second });
        yield* automations.updateDraft({
          id: second,
          revision: draft.draft.revision,
          name: "Nouvelles issues",
        });
        tracker.failing.reads = "Could not list issues: unauthenticated";
        // Every half minute for ten minutes: tried at 0, 2 and 6 minutes, then not before 14.
        yield* sweepFor("2026-12-23T09:00:00.000Z", 10);
        assert.lengthOf(tracker.listings, 6);
        const list = (yield* inbox.list.pipe(Stream.take(1), Stream.runCollect))[0]!.items;
        assert.lengthOf(list, 1);
        const [item] = list;
        assert.deepStrictEqual(
          item?.kind === "failure"
            ? { trouble: item.trouble, service: item.service, automations: item.automations.length }
            : {},
          { trouble: "disconnected", service: "linear", automations: 2 },
        );
        const problems = (yield* automations.list).automations.map((each) => each.problem);
        assert.deepStrictEqual(problems, ["disconnected", "disconnected"]);
        const runs = yield* AutomationRuns.AutomationRuns;
        const [noted] = (yield* runs.events({ id: second })).events;
        assert.strictEqual(noted?.about?.code, "disconnected");
        assert.strictEqual(noted?.about?.name, "linear", "the history names what was down");

        tracker.failing.reads = null;
        yield* sweepFor("2026-12-23T09:30:00.000Z", 1);
        assert.isUndefined((yield* automations.list).automations[0]?.problem);
        const after = (yield* inbox.list.pipe(Stream.take(1), Stream.runCollect))[0]!.items;
        assert.isNotNull(after[0]?.doneAt, "it goes by itself once it reads again");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { trouble: "disconnected" },
    { trouble: "missingTool" },
    { trouble: "missingTool", of: "pull requests" },
    // Told of the service that is down, while another one there waits for its account.
    { trouble: "unavailable", isLost: true },
  ])("reads again soon once what was lost for long is back (%o)", ({ of, ...lost }) =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(
          of === undefined
            ? changedTo("Triage")
            : { type: "pullRequestOpened", project: "project-1" },
        );
        tracker.failing.reads = "Could not list issues";
        Object.assign(tracker.failing, lost);
        yield* sweepFor("2026-12-23T09:00:00.000Z", 60);
        tracker.failing.reads = null;
        yield* sweepFor("2026-12-23T10:00:30.000Z", 5);
        const [lists] = yield* inbox.list.pipe(Stream.take(1), Stream.runCollect);
        assert.lengthOf(lists!.items, 1);
        assert.isNotNull(lists!.items[0]?.doneAt);
      }).pipe(Effect.provide(layer));
    }),
  );

  /** Linear cut off for some automations, and what the inbox then says of it, still open. */
  const outage = Effect.gen(function* () {
    const inbox = yield* AutomationInbox.AutomationInbox;
    const fails = (
      id: AutomationId,
      clock: string,
      {
        trouble = "disconnected",
        project = "atelier",
        account = "linear.app",
        ...more
      }: {
        readonly trouble?: string;
        readonly project?: string;
        readonly account?: string;
        readonly workedAt?: string;
      } = {},
    ) =>
      inbox.watchFailed({
        ...more,
        account,
        service: "linear",
        trouble,
        items: "issues",
        project,
        automations: [{ id, name: "" }],
        at: `2026-12-23T${clock}:00.000Z`,
      });
    const open = inbox.list.pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.map((lists) =>
        lists[0]!.items.flatMap((item) =>
          item.kind === "failure" && item.doneAt === null ? [item] : [],
        ),
      ),
    );
    const putAway = Effect.flatMap(open, (items) => inbox.done(items.map((item) => item.id)));
    return { inbox, fails, open, putAway };
  });

  it.effect("does not tell an outage again once put away, until it is over", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const first = yield* automationWith(changedTo("Triage"));
        const second = yield* automationWith(opened("project-1"));
        const { inbox, fails, open, putAway } = yield* outage;

        yield* fails(first, "09:00");
        assert.lengthOf(yield* open, 1);
        yield* putAway;
        yield* fails(first, "10:00");
        yield* fails(first, "11:00", { trouble: "unavailable" });
        // Another automation of the project meets it, and the first no longer waits.
        yield* fails(second, "12:00");
        yield* inbox.watchRecovered([first]);
        yield* fails(second, "13:00");
        assert.lengthOf(yield* open, 0);

        yield* inbox.watchRecovered([second]);
        yield* fails(second, "14:00");
        assert.lengthOf(yield* open, 1, "a new outage is told");
        yield* inbox.watchRecovered([second]);
        assert.lengthOf(yield* open, 0);

        // Down long enough to be told, put away; then something the owner has to do.
        yield* fails(first, "15:00", { trouble: "unavailable" });
        yield* fails(first, "16:00", { trouble: "unavailable" });
        yield* putAway;
        yield* fails(first, "17:00", { trouble: "waiting" });
        assert.lengthOf(yield* open, 0);
        yield* fails(first, "18:00");
        assert.lengthOf(yield* open, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("puts away only the projects told of: another one cut off is told", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const first = yield* automationWith(opened("project-1"));
        const second = yield* automationWith(opened("project-2"));
        const third = yield* automationWith(opened("project-3"));
        const { inbox, fails, open, putAway } = yield* outage;
        yield* fails(first, "09:00", { project: "one" });
        yield* putAway;

        // Down for a moment, it is not told yet, however long the first has been.
        yield* fails(second, "10:00", { project: "two", trouble: "unavailable" });
        assert.lengthOf(yield* open, 0);
        yield* fails(second, "10:02", { project: "two" });
        assert.lengthOf((yield* open)[0]!.automations, 1);
        yield* fails(third, "10:03", { project: "three" });
        yield* fails(first, "10:04", { project: "one" });
        const [both] = yield* open;
        assert.deepStrictEqual(both?.projects, ["two", "three"]);
        assert.lengthOf(both!.automations, 2);

        yield* inbox.watchRecovered([third]);
        assert.deepStrictEqual((yield* open)[0]?.projects, ["two"]);
        yield* inbox.watchRecovered([second]);
        assert.lengthOf(yield* open, 0, "what is left was put away");
        yield* fails(first, "11:00", { project: "one" });
        assert.lengthOf(yield* open, 0);
        yield* fails(second, "11:00", { project: "two" });
        assert.lengthOf(yield* open, 1, "cut off once more");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { over: "deleted" },
    { over: "paused" },
    { over: "publishedElsewhere" },
    { over: "readElsewhere" },
  ] as const)("forgets what was put away once nothing waits on it: $over", ({ over }) =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        // It carries the message, and stays cut off throughout.
        const other = yield* automationWith(opened("project-3"));
        const first = yield* automationWith(opened("project-1"));
        const { fails, open, putAway } = yield* outage;
        yield* fails(other, "09:00", { project: "three" });
        yield* fails(first, "09:00");
        yield* putAway;
        if (over === "deleted") yield* automations.delete({ id: first });
        if (over === "paused") yield* runs.setEnabled({ id: first, enabled: false });
        if (over === "publishedElsewhere") {
          const { draft } = yield* automations.updateDraft({
            id: first,
            revision: 0,
            graph: {
              trigger: opened("project-2"),
              steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Bonjour" }] }],
              links: [{ from: "trigger", to: "tell" }],
            },
          });
          yield* runs.publish(
            { id: first, baseVersion: 1, revision: draft?.revision ?? -1 },
            false,
          );
        }
        // Its state is gone: said by reading the project, which works again.
        if (over === "readElsewhere") {
          yield* fails(first, "10:00", {
            trouble: "missingState",
            account: AutomationInbox.targetAccount(first),
          });
        }
        const next = yield* automationWith(opened("project-1"));
        yield* fails(next, "12:00");
        const told = (yield* open).filter((item) => item.trouble === "disconnected");
        assert.lengthOf(told, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("leaves an outage to another automation when the one it was told on is deleted", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const automations = yield* Automations.Automations;
        const first = yield* automationWith(opened("project-1"));
        const second = yield* automationWith(opened("project-2"));
        const third = yield* automationWith(opened("project-2"));
        const { fails, open, putAway } = yield* outage;
        yield* fails(first, "09:00", { project: "one" });
        yield* fails(second, "09:00", { project: "two" });
        yield* fails(third, "09:00", { project: "two" });
        yield* automations.delete({ id: first });
        assert.lengthOf(yield* open, 1, "still there for the others");
        yield* fails(second, "10:00", { project: "two" });
        assert.deepStrictEqual((yield* open)[0]?.projects, ["two"]);

        yield* putAway;
        yield* automations.delete({ id: second });
        yield* fails(third, "11:00", { project: "two" });
        assert.lengthOf(yield* open, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("puts an outage away once the last automation it waits for is deleted", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const runs = yield* AutomationRuns.AutomationRuns;
        const { inbox, fails, open } = yield* outage;
        // The message is told on the first, which stays and reads again.
        const reads = yield* automationWith(opened("project-1"));
        const last = yield* automationWith(opened("project-2"));
        yield* fails(reads, "09:00", { project: "one" });
        yield* fails(last, "09:00", { project: "two" });
        yield* inbox.watchRecovered([reads]);
        assert.lengthOf(yield* open, 1);
        yield* runs.delete({ id: last });
        assert.lengthOf(yield* open, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("puts away by itself a message left with nothing that waits on it", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        const { inbox, fails, open } = yield* outage;
        const reads = yield* automationWith(daily);
        const last = yield* automationWith(daily);
        yield* fails(reads, "09:00", { project: "one" });
        yield* fails(last, "09:00", { project: "two" });
        yield* inbox.watchRecovered([reads]);
        // As a version before this one left it.
        yield* automations.delete({ id: last });
        yield* runs.sweep;
        assert.lengthOf(yield* open, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("marks nothing on an automation paused while its project was read", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        const id = yield* automationWith(opened("project-1"));
        const { fails, open } = yield* outage;
        yield* runs.setEnabled({ id, enabled: false });
        yield* fails(id, "09:01");
        assert.lengthOf(yield* open, 0);
        assert.isUndefined((yield* automations.list).automations[0]?.problem);
      }).pipe(Effect.provide(layer));
    }),
  );

  /** Every half minute, puts away whatever the inbox says of an outage; how many times it did. */
  const putAwayAtOnce = (from: string, minutes: number) =>
    Effect.gen(function* () {
      const { open, putAway } = yield* outage;
      const said: Array<string> = [];
      for (let tick = 0; tick <= minutes * 2; tick++) {
        yield* sweepFor(
          DateTime.formatIso(DateTime.makeUnsafe(Date.parse(from) + tick * 30_000)),
          0,
        );
        said.push(...(yield* open).map((item) => item.id));
        yield* putAway;
      }
      return said;
    });

  it.effect.each([
    { trouble: "disconnected", minutes: 20 },
    { trouble: "unavailable", minutes: 40 },
  ] as const)(
    "tells an outage of thirty projects once, put away as soon as it shows ($trouble)",
    ({ trouble, minutes }) =>
      Effect.gen(function* () {
        const { tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T09:00:00.000Z");
          for (const number of numbers(1, 30)) yield* automationWith(opened(`project-${number}`));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 5);
          Object.assign(tracker.failing, { reads: "Linear is not there", trouble });
          assert.lengthOf(yield* putAwayAtOnce("2026-12-23T09:06:00.000Z", minutes), 1);

          tracker.failing.reads = null;
          yield* sweepFor("2026-12-23T11:00:00.000Z", 5);
          tracker.failing.reads = "Linear is not there";
          const again = yield* putAwayAtOnce("2026-12-23T11:06:00.000Z", minutes);
          assert.lengthOf(again, 1, "a new outage is told, once");
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("tells one outage of thirty projects when the server starts in the middle of it", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        for (const number of numbers(1, 30)) yield* automationWith(opened(`project-${number}`));
        tracker.failing.reads = "Linear is not there";
        assert.lengthOf(yield* putAwayAtOnce("2026-12-23T09:00:00.000Z", 20), 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("tells of a project cut off later, or first watched once the outage was put away", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const [first, second, third] = [
          yield* automationWith(opened("project-1")),
          yield* automationWith(opened("project-2")),
          yield* automationWith(opened("project-3")),
        ];
        const { fails, open, putAway } = yield* outage;
        yield* fails(first, "09:00", { project: "one" });
        yield* putAway;
        const workedAt = (clock: string) => `2026-12-23T${clock}:00.000Z`;
        // Found down for the first time, and not read since before the outage: it is the same one.
        yield* fails(second, "09:02", { project: "two", workedAt: workedAt("08:59") });
        assert.lengthOf(yield* open, 0);
        yield* fails(second, "09:04", { project: "two" });
        assert.lengthOf(yield* open, 0, "and it stays so");
        yield* fails(third, "09:10", { project: "three", workedAt: workedAt("09:01") });
        assert.deepStrictEqual((yield* open)[0]?.projects, ["three"]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("tells of a project down for another reason than the outage put away", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const cut = yield* automationWith(opened("project-1"));
        const down = yield* automationWith(opened("project-2"));
        const { open, putAway } = yield* outage;
        const { projects } = tracker.failing;
        yield* sweepFor("2026-12-23T09:00:00.000Z", 5);
        projects.set("project-2", "unavailable");
        yield* sweepFor("2026-12-23T09:05:30.000Z", 2.5);
        projects.set("project-1", "disconnected");
        yield* sweepFor("2026-12-23T09:08:30.000Z", 0.5);
        assert.deepStrictEqual(
          (yield* open).map((item) => item.automationId),
          [cut],
        );
        yield* putAway;
        yield* sweepFor("2026-12-23T09:09:30.000Z", 5);
        projects.delete("project-1");
        yield* sweepFor("2026-12-23T09:15:00.000Z", 15);
        assert.deepStrictEqual(
          (yield* open).map(({ automationId, trouble }) => ({ automationId, trouble })),
          [{ automationId: down, trouble: "unavailable" }],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("tells of a project found down late once it is down for another reason", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const first = yield* automationWith(opened("project-1"));
        const second = yield* automationWith(opened("project-2"));
        const { inbox, fails, open, putAway } = yield* outage;
        const late = { project: "two", workedAt: "2026-12-23T08:59:00.000Z" };
        yield* fails(first, "09:00", { project: "one" });
        yield* putAway;
        yield* fails(second, "09:01", late);
        yield* fails(second, "09:05", { ...late, trouble: "unavailable" });
        assert.lengthOf(yield* open, 0, "down for less than ten minutes");
        yield* fails(first, "09:06", { project: "one", trouble: "unavailable" });
        assert.lengthOf(yield* open, 0, "the message named this one");
        yield* fails(second, "09:15", { ...late, trouble: "unavailable" });
        const told = Effect.map(open, (items) =>
          items.map(({ projects, trouble }) => ({ projects, trouble })),
        );
        assert.deepStrictEqual(yield* told, [{ projects: ["two"], trouble: "unavailable" }]);

        // The outage put away is over, and nothing of it is left to silence the next.
        yield* inbox.watchRecovered([first]);
        yield* putAway;
        yield* fails(second, "09:20", late);
        assert.deepStrictEqual(yield* told, [{ projects: ["two"], trouble: "disconnected" }]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("tells once of thirty projects whose service stops answering, then asks to wait", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        for (const number of numbers(1, 30)) yield* automationWith(opened(`project-${number}`));
        Object.assign(tracker.failing, { reads: "Linear is not there", trouble: "unavailable" });
        const said = yield* putAwayAtOnce("2026-12-23T09:00:00.000Z", 40);
        tracker.failing.trouble = "waiting";
        said.push(...(yield* putAwayAtOnce("2026-12-23T09:40:30.000Z", 40)));
        assert.lengthOf(said, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("stays put away when a project is read meanwhile", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(opened("project-1"));
        yield* automationWith(opened("project-2"));
        const { open, putAway } = yield* outage;
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.failing.reads = "Linear is not there";
        let puts = 0;
        // Put away as the second of the two is read.
        const onSecond = Effect.suspend(() => {
          tracker.once.listed = Effect.suspend(() => {
            puts += 1;
            return Effect.orDie(putAway);
          });
          return Effect.void;
        });
        tracker.once.listed = onSecond;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 10);
        assert.strictEqual(puts, 1);
        assert.lengthOf(yield* open, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("stays put away at whichever moment of a failed read that is asked", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T00:00:00.000Z");
        const first = yield* automationWith(opened("project-1"));
        const second = yield* automationWith(opened("project-2"));
        const { inbox, fails, open } = yield* outage;
        let minute = 0;
        const next = () => {
          minute += 1;
          const pad = (number: number) => String(number).padStart(2, "0");
          return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
        };
        for (const known of [true, false]) {
          for (const turns of numbers(0, 80)) {
            const before = next();
            yield* fails(first, next(), { project: "one" });
            const ids = (yield* open).map((item) => item.id);
            const read = known
              ? fails(first, next(), { project: "one" })
              : fails(second, next(), {
                  project: "two",
                  workedAt: `2026-12-23T${before}:00.000Z`,
                });
            // Gives way all along, as it does when the server has much to do.
            const reading = yield* read.pipe(
              Effect.provideService(Scheduler.MaxOpsBeforeYield, 8),
              Effect.forkChild,
            );
            for (let turn = 0; turn < turns; turn++) yield* Effect.yieldNow;
            yield* inbox.done(ids);
            yield* Fiber.join(reading);
            yield* fails(first, next(), { project: "one" });
            yield* fails(second, next(), { project: "two" }).pipe(
              Effect.when(Effect.succeed(!known)),
            );
            assert.lengthOf(yield* open, 0, `known: ${known}, after ${turns} turns`);
            yield* inbox.watchRecovered([first, second]);
          }
        }
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("puts away once a message a version before this one opened", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const sql = yield* SqlClient.SqlClient;
        const first = yield* automationWith(opened("project-1"));
        const { fails, open, putAway } = yield* outage;
        yield* fails(first, "09:00");
        yield* sql`
          UPDATE automation_inbox SET body_json = json_remove(body_json, '$.down', '$.spreadAt')
        `;
        yield* putAway;
        yield* fails(first, "09:05");
        assert.lengthOf(yield* open, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("takes a message an app only says was read for no more than that", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const runs = yield* AutomationRuns.AutomationRuns;
        const first = yield* automationWith(opened("project-1"));
        const { fails, open } = yield* outage;
        const ids = Effect.map(open, (items) => items.map((item) => item.id));
        yield* fails(first, "09:00");
        yield* runs.inboxDone({ ids: yield* ids });
        yield* fails(first, "10:00");
        assert.lengthOf(yield* open, 1);
        yield* runs.inboxDone({ ids: yield* ids, putAway: true });
        yield* fails(first, "11:00");
        assert.lengthOf(yield* open, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("says nothing of a service down for less than ten minutes, then says it once", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(changedTo("Triage"));
        tracker.failing.reads = "Linear is not answering";
        tracker.failing.trouble = "unavailable";
        const items = inbox.list.pipe(
          Stream.take(1),
          Stream.runCollect,
          Effect.map((lists) => lists[0]!.items),
        );
        // Tried at 0, 2 and 6 minutes: no message yet, though the page shows it.
        yield* sweepFor("2026-12-23T09:00:00.000Z", 10);
        assert.lengthOf(yield* items, 0);
        assert.strictEqual((yield* automations.list).automations[0]?.problem, "unavailable");
        // Tried again at 14 minutes: down for longer than ten.
        yield* sweepFor("2026-12-23T09:10:00.000Z", 6);
        const [item] = yield* items;
        assert.strictEqual(item?.kind === "failure" ? item.trouble : undefined, "unavailable");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("never starts on a change of an issue an automation created", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        const made = issueOf({ key: "7", createdAt: "2026-12-23T09:01:10.000Z", state: "Backlog" });
        tracker.issues.push(made);
        yield* inbox.intend({
          runId: "run-0",
          step: "file",
          automationId: id,
          intent: {
            kind: "issueCreate",
            target: "project-1",
            body: made.title,
            after: null,
            afterAt: null,
          },
        });
        yield* inbox.claim("run-0", "file", made.url, null);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        tracker.issues[0] = {
          ...made,
          state: { name: "Triage", category: "open" },
          updatedAt: "2026-12-23T09:03:30.000Z",
        };
        yield* sweepFor("2026-12-23T09:04:00.000Z", 2);
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(layer));
    }),
  );
});

/** The issues a run started on, each by its number, in order. */
const startedOn = (started: ReadonlyArray<Started>) =>
  started.map(({ key }) => Number(/VEL-(\d+)/.exec(key)?.[1]));
const byNumber = (left: number, right: number) => left - right;
const numbers = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => from + index);

const endRuns = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE workflow_runs SET ended_at = started_at WHERE ended_at IS NULL`;
});

describe("a queue that is full", () => {
  it.effect.each([
    { trigger: opened("project-1"), reads: 0 },
    // An issue that stops matching meanwhile has to be seen: its return is a new change.
    { trigger: changedTo("Triage"), reads: 6 },
  ])(
    "leaves what comes to start once there is room, after $reads reads meanwhile",
    ({ trigger, reads }) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T09:00:00.000Z");
          const id = yield* automationWith(trigger);
          yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
          yield* running(id, AutomationRuns.QUEUED_AT_MOST + 1);
          for (const key of ["0", "1"]) {
            tracker.issues.push(issueOf({ key, createdAt: `2026-12-23T09:01:0${key}.000Z` }));
          }
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          tracker.listings.length = 0;
          yield* sweepFor("2026-12-23T09:04:00.000Z", 5);
          assert.lengthOf(started, 0);
          assert.lengthOf(tracker.listings, reads);
          assert.deepStrictEqual(yield* events, []);
          yield* endRuns;
          yield* sweepFor("2026-12-23T09:12:00.000Z", 1);
          assert.deepStrictEqual(startedOn(started), [0, 1]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("says what fills it while it is on: runs that wait, blocked ones, or both", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const id = yield* automationWith(opened("project-1"));
        const fills = Effect.map(runs.list, ({ automations }) => automations[0]?.queueFull);
        const stop = (count: number) => sql`
          UPDATE workflow_runs SET status = 'paused' WHERE run_id IN (
            SELECT run_id FROM workflow_runs WHERE ended_at IS NULL ORDER BY run_id LIMIT ${count}
          )
        `;
        yield* running(id, AutomationRuns.QUEUED_AT_MOST + 1);
        assert.deepStrictEqual(yield* fills, { count: 20, by: "turn" });
        yield* stop(3);
        assert.deepStrictEqual(yield* fills, { count: 20, by: "mixed" });
        // All but the one going on, which makes room once it ends.
        yield* stop(20);
        assert.deepStrictEqual(yield* fills, { count: 20, by: "mixed" });
        yield* stop(21);
        assert.deepStrictEqual(yield* fills, { count: 21, by: "blocked" });
        yield* sql`UPDATE workflow_runs SET ended_at = started_at WHERE run_id = 'held-0'`;
        assert.isUndefined(yield* fills);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("says nothing of it once paused, nor where runs do not queue", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        // Both are created at the same time, so the list gives them in any order.
        const fills = (id: AutomationId) =>
          Effect.map(
            runs.list,
            ({ automations }) => automations.find((each) => each.id === id)?.queueFull,
          );
        const parallel = yield* automationWith(opened("project-1"), "parallel");
        yield* running(parallel, AutomationRuns.QUEUED_AT_MOST + 1);
        yield* sql`UPDATE workflow_runs SET run_id = 'other-' || run_id`;
        const queued = yield* automationWith(opened("project-1"), "queue");
        yield* running(queued, AutomationRuns.QUEUED_AT_MOST + 1);
        assert.isUndefined(yield* fills(parallel));
        assert.deepStrictEqual(yield* fills(queued), { count: 20, by: "turn" });
        yield* runs.setEnabled({ id: queued, enabled: false });
        assert.isUndefined(yield* fills(queued));
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("keeps a start that failed to be tried again once there is room", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
        tracker.issues.push(issueOf({ key: "0", createdAt: "2026-12-23T09:01:00.000Z" }));
        failing.starts = 1;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 0);
        yield* running(id, AutomationRuns.QUEUED_AT_MOST + 1);
        yield* sweepFor("2026-12-23T09:04:00.000Z", 1);
        assert.lengthOf(started, 0);
        yield* endRuns;
        yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), [0]);
      }).pipe(Effect.provide(layer));
    }),
  );
});

describe("a read under way", () => {
  it.effect.each([opened("project-1"), changedTo("Triage")])(
    "for the first time, still says where to start from once published again (%o)",
    (trigger) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const automations = yield* Automations.Automations;
          yield* at("2026-12-23T09:00:00.000Z");
          const id = yield* automationWith(trigger);
          tracker.once.listed = republish(id, trigger).pipe(
            Effect.provideService(Automations.Automations, automations),
            Effect.orDie,
          );
          yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
          assert.strictEqual((yield* automations.find({ id })).publishedVersion, 2);
          tracker.issues.push(issueOf({ key: "0", createdAt: "2026-12-23T09:00:30.000Z" }));
          yield* sweepFor("2026-12-23T09:01:00.000Z", 1);
          assert.deepStrictEqual(startedOn(started), [0]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("says nothing of where to start from once published on another project", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        tracker.once.listed = republish(id, opened("project-2")).pipe(
          Effect.provideService(Automations.Automations, automations),
          Effect.orDie,
        );
        yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
        assert.isUndefined(yield* inbox.watch(id));
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("leaves to a version published meanwhile what the one before did not start on", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        yield* at("2026-12-23T09:00:00.000Z");
        const labelled = { type: "issueOpened", project: "project-1", labels: ["bug"] } as const;
        const id = yield* automationWith(labelled);
        yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
        tracker.issues.push(issueOf({ key: "0", createdAt: "2026-12-23T09:00:30.000Z" }));
        tracker.once.listed = republish(id, opened("project-1")).pipe(
          Effect.provideService(Automations.Automations, automations),
          Effect.orDie,
        );
        yield* sweepFor("2026-12-23T09:01:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), [0]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts nothing it found before a pause, once turned on again", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
        tracker.issues.push(issueOf({ key: "0", createdAt: "2026-12-23T09:00:30.000Z" }));
        tracker.once.listed = runs
          .setEnabled({ id, enabled: false })
          .pipe(Effect.andThen(runs.setEnabled({ id, enabled: true })), Effect.orDie);
        yield* sweepFor("2026-12-23T09:01:00.000Z", 1);
        assert.lengthOf(started, 0);
        tracker.issues.push(issueOf({ key: "1", createdAt: "2026-12-23T09:02:30.000Z" }));
        yield* sweepFor("2026-12-23T09:03:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), [1]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("tries no failed start again once its watch was forgotten", () =>
    Effect.gen(function* () {
      const { started, failing, gate, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* runs.sweep;
        for (const key of ["0", "1"]) {
          tracker.issues.push(issueOf({ key, createdAt: `2026-12-23T09:01:0${key}.000Z` }));
        }
        failing.starts = 2;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 0);
        gate.entered = yield* Deferred.make<void>();
        gate.open = yield* Deferred.make<void>();
        yield* at("2026-12-23T09:04:00.000Z");
        const reading = yield* Effect.forkChild(runs.sweep);
        yield* Deferred.await(gate.entered);
        yield* (yield* AutomationInbox.AutomationInbox).forgetWatch(id);
        yield* Deferred.succeed(gate.open, undefined);
        yield* Fiber.join(reading);
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(layer));
    }),
  );
});

describe("a run for real while no engine can run it", () => {
  it.effect.each([
    ["its version is set aside", "This automation cannot run for now"],
    ["the engine is stopped", "Workflows are stopped."],
  ] as const)("is turned down with why, and never starts by itself later: %s", ([why, problem]) =>
    Effect.gen(function* () {
      const { started, failing, layer } = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith({ type: "manual" });
        const runs = yield* AutomationRuns.AutomationRuns;
        const tried = yield* triedRun({ id });
        failing.unregistered = why === "its version is set aside";
        failing.stopped = why === "the engine is stopped";
        const refused = yield* Effect.flip(runs.runNow(tried, "test")).pipe(
          Effect.raceFirst(Effect.forever(TestClock.adjust("250 millis"))),
        );
        assert.strictEqual(refused._tag, "AutomationRunError");
        assert.include(refused.message, problem);
        assert.notInclude(refused.message, id);

        failing.unregistered = false;
        failing.stopped = false;
        yield* sweepFor("2026-12-23T09:05:00.000Z", 90);
        assert.lengthOf(started, 0);
        assert.lengthOf(yield* sql`SELECT 1 FROM automation_retries`, 0);
        // The same try still runs once the engine can, whatever became of the draft.
        yield* sql`UPDATE automations SET draft_json = '{}'`;
        yield* runs.runNow(tried, "test");
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(layer));
    }),
  );
});

describe("what comes while a bot step's automation paused by itself", () => {
  it.effect("a run for real is refused, or starts at once: it is never kept for later", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: "open" });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 1);
        const tried = yield* triedRun({ id, item: "https://linear.app/atelier/issue/VEL-0" });
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        const kept = Effect.map(listed, (each) => [each?.enabled, each?.heldStarts]);
        assert.deepStrictEqual(yield* kept, [false, 1]);

        const paused = yield* Effect.flip(runs.runNow(tried, "test"));
        assert.strictEqual(paused._tag, "AutomationPausedError");
        assert.deepStrictEqual(yield* kept, [false, 1]);

        // On again without what it kept, its queue is full: refused with why, and kept nowhere.
        yield* running(id, AutomationRuns.QUEUED_AT_MOST + 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true, held: "drop" });
        const full = yield* Effect.flip(runs.runNow(tried, "test"));
        assert.deepInclude(full, { _tag: "AutomationRunError", code: "queueFull" });
        assert.deepStrictEqual(yield* kept, [true, 0]);

        // Once there is room nothing starts by itself; asked again, it starts once.
        yield* endRuns;
        yield* sweepFor("2026-12-23T09:06:00.000Z", 3);
        assert.lengthOf(harness.started, 0);
        const first = yield* runs.runNow(tried, "test");
        assert.lengthOf(harness.started, 1);
        assert.deepStrictEqual(yield* kept, [true, 0]);
        yield* endRuns;
        yield* sweepFor("2026-12-23T09:10:00.000Z", 3);
        assert.lengthOf(harness.started, 1);
        assert.isNotEmpty(first.runId);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("all starts, in the order it came, turned on while its queue is almost full", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: "open" });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* running(id, AutomationRuns.QUEUED_AT_MOST);
        issuesAt("2026-12-23T09:01:00.000Z", 0, 260);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.strictEqual((yield* listed)?.heldStarts, 200);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started), []);
        assert.deepInclude(yield* listed, { enabled: true, heldStarts: 200, heldFull: true });
        // Each run ends before the next one starts.
        const later = DateTime.makeUnsafe("2026-12-23T10:10:00.000Z");
        for (let turn = 0; turn < 280; turn++) {
          yield* endRuns;
          yield* sweepFor(DateTime.formatIso(DateTime.add(later, { minutes: 4 * turn })), 0);
        }
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 260));
        assert.deepStrictEqual(
          (yield* events).filter((event) => event.kind !== "cancelled"),
          [],
        );
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("waits for an engine that has its version, however long, and keeps its order", () =>
    Effect.gen(function* () {
      const harness = yield* setup();
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.unregistered = true;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        issuesAt("2026-12-23T09:05:30.000Z", 3, 2);
        yield* sweepFor("2026-12-23T09:06:00.000Z", 90);
        assert.strictEqual((yield* listed)?.heldStarts, 5);
        // An engine that comes back while they are looked at starts none before the first.
        harness.failing.registeredAfter = 1;
        yield* sweepFor("2026-12-23T10:40:00.000Z", 2);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 5));
        // Said once after an hour.
        assert.deepStrictEqual(
          (yield* events).filter((event) => event.kind !== "cancelled"),
          [{ kind: "missed", count: 1 }],
        );
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts in its order though the engine starts again meanwhile", () =>
    Effect.gen(function* () {
      const harness = yield* setup();
      yield* Effect.gen(function* () {
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 5);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.starts = 1;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 5));
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts first, before what comes once it is on, though it skips while a run goes", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(
          harness.tracker,
          opened("project-1"),
          "skip",
        );
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* running(id, 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        issuesAt("2026-12-23T09:05:30.000Z", 3, 2);
        yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
        assert.lengthOf(harness.started, 0);
        assert.strictEqual((yield* listed)?.heldStarts, 3);
        yield* endRuns;
        yield* sweepFor("2026-12-23T09:08:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 3));
        // As ever with that setting, what comes during a run is skipped, and said.
        assert.deepStrictEqual(
          (yield* events).filter((event) => event.kind !== "cancelled"),
          [{ kind: "skipped", count: 2 }],
        );
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("keeps two hundred changed issues at most, and reads the rest once there is room", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker, changedTo("Triage"));
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 205);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.strictEqual((yield* listed)?.heldStarts, 200);
        yield* at("2026-12-23T09:10:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:11:00.000Z", 60 * 11);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 205));
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("leaves a failed start to be tried again when there is no room to keep it", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
        for (const key of ["200", "201"]) {
          tracker.issues.push(issueOf({ key, createdAt: "2026-12-23T09:01:00.000Z" }));
        }
        failing.starts = 2;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 0);
        for (const key of numbers(0, 199)) {
          yield* sql`
            INSERT INTO automation_held_starts (
              automation_id, start_key, trigger_json, watched, held_at
            ) VALUES (
              ${id}, ${`VEL-${key}`}, '{}', 'issueOpened:project-1', '2026-12-23T09:01:00.000Z'
            )
          `;
        }
        yield* sweepFor("2026-12-23T09:04:00.000Z", 2);
        assert.deepStrictEqual(startedOn(started).toSorted(byNumber).slice(-2), [200, 201]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("turned on without what it kept during a read, starts nothing that read found", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 2);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.strictEqual((yield* listed)?.heldStarts, 2);
        issuesAt("2026-12-23T09:03:00.000Z", 2, 3);
        harness.tracker.once.listed = runs
          .setEnabled({ id, enabled: true, held: "drop" })
          .pipe(Effect.orDie);
        yield* sweepFor("2026-12-23T09:04:00.000Z", 0);
        assert.strictEqual((yield* listed)?.enabled, true);
        issuesAt("2026-12-23T09:05:00.000Z", 5, 1);
        yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started), [5]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("no longer says the rest will be read once a person paused it", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 205);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.strictEqual((yield* listed)?.heldFull, true);
        yield* runs.setEnabled({ id, enabled: false });
        const paused = yield* listed;
        assert.deepStrictEqual([paused?.heldStarts, paused?.heldFull], [200, undefined]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts behind what it still keeps, once it is on again", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 25);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        assert.lengthOf(harness.started, 20);
        assert.deepStrictEqual([(yield* listed)?.enabled, (yield* listed)?.heldStarts], [true, 5]);
        // Asked twice, as from another device, it starts no more of them.
        yield* at("2026-12-23T09:05:30.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        assert.lengthOf(harness.started, 20);
        issuesAt("2026-12-23T09:06:00.000Z", 25, 3);
        yield* sweepFor("2026-12-23T09:07:00.000Z", 60);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 28));
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts on an old issue that changed meanwhile", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const old = "2026-12-23T08:00:00.000Z";
        for (const key of [0, 1, 2]) {
          harness.tracker.issues.push(
            issueOf({ key: String(key), createdAt: old, state: key === 2 ? "Triage" : "Backlog" }),
          );
        }
        const { id, listed } = yield* pausedBot(harness.tracker, changedTo("Triage"));
        const runs = yield* AutomationRuns.AutomationRuns;
        harness.tracker.issues[0] = moved("0", old, "2026-12-23T09:01:00.000Z");
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.deepStrictEqual([(yield* listed)?.enabled, (yield* listed)?.heldStarts], [false, 1]);
        harness.tracker.issues[1] = moved("1", old, "2026-12-23T09:04:00.000Z");
        yield* sweepFor("2026-12-23T09:05:00.000Z", 1);
        yield* at("2026-12-23T09:10:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:11:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started), [0, 1]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts as often as an active one on an issue that changed several times", () =>
    Effect.gen(function* () {
      const old = "2026-12-23T08:00:00.000Z";
      const startsWhile = (paused: boolean) =>
        Effect.gen(function* () {
          const harness = yield* setup({ recordRuns: true });
          yield* Effect.gen(function* () {
            const { issues } = harness.tracker;
            issues.push(issueOf({ key: "0", createdAt: old, state: "Backlog" }));
            issues.push(issueOf({ key: "1", createdAt: old, state: "Backlog" }));
            const { id, listed } = yield* pausedBot(harness.tracker, changedTo("Triage"));
            const runs = yield* AutomationRuns.AutomationRuns;
            const sql = yield* SqlClient.SqlClient;
            if (!paused) yield* sql`DELETE FROM workflow_runs`;
            issues[0] = moved("0", old, "2026-12-23T09:01:00.000Z");
            yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
            assert.strictEqual((yield* listed)?.enabled, !paused);
            // Moved in, edited there, moved out, then in again: two times it comes to match.
            issues[1] = moved("1", old, "2026-12-23T09:04:00.000Z");
            yield* sweepFor("2026-12-23T09:05:00.000Z", 1);
            issues[1] = moved("1", old, "2026-12-23T09:07:00.000Z");
            yield* sweepFor("2026-12-23T09:08:00.000Z", 1);
            issues[1] = moved("1", old, "2026-12-23T09:10:00.000Z", "Backlog");
            yield* sweepFor("2026-12-23T09:11:00.000Z", 1);
            issues[1] = moved("1", old, "2026-12-23T09:13:00.000Z");
            yield* sweepFor("2026-12-23T09:14:00.000Z", 1);
            if (paused) {
              assert.lengthOf(harness.started, 0);
              yield* runs.setEnabled({ id, enabled: true });
              yield* sweepFor("2026-12-23T09:17:00.000Z", 1);
            }
          }).pipe(Effect.provide(harness.layer));
          return startedOn(harness.started);
        });
      assert.deepStrictEqual(yield* startsWhile(false), [0, 1, 1]);
      assert.deepStrictEqual(yield* startsWhile(true), [0, 1, 1]);
    }),
  );

  it.effect("lets the runs that wait their turn go on", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { listed, issuesAt } = yield* pausedBot(harness.tracker);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO workflow_pool_places (pool, size, run_id, name, state)
          SELECT workflow, 1, run_id, 'run', 'queued' FROM workflow_runs LIMIT 1
        `;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 1);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.deepStrictEqual([(yield* listed)?.enabled, (yield* listed)?.heldStarts], [false, 1]);
        assert.lengthOf(harness.cancelled, 0);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts nothing on what came once a person paused it too", () =>
    Effect.gen(function* () {
      for (const held of ["start", "drop"] as const) {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
          const runs = yield* AutomationRuns.AutomationRuns;
          issuesAt("2026-12-23T09:01:00.000Z", 0, 2);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          yield* runs.setEnabled({ id, enabled: false });
          yield* sweepFor("2026-12-23T09:04:00.000Z", 0);
          issuesAt("2026-12-23T09:04:30.000Z", 2, 2);
          yield* sweepFor("2026-12-23T09:05:00.000Z", 2);
          // Nothing starts by itself: what was kept before waits for that person's choice.
          assert.lengthOf(harness.started, 0);
          assert.strictEqual((yield* listed)?.heldStarts, 2);
          yield* runs.setEnabled({ id, enabled: true, held });
          issuesAt("2026-12-23T09:08:00.000Z", 4, 1);
          yield* sweepFor("2026-12-23T09:09:00.000Z", 1);
          assert.deepStrictEqual(startedOn(harness.started), held === "start" ? [0, 1, 4] : [4]);
        }).pipe(Effect.provide(harness.layer));
      }
    }),
  );

  it.effect.each([
    { by: "its owner", draft: "" },
    { by: "a bot", draft: "" },
    { by: "its owner", draft: ", its draft unreadable" },
    { by: "a bot", draft: ", its draft unreadable" },
  ])(
    "paused by $by$draft, keeps what it had kept, nothing since, and stops the runs that wait",
    ({ by, draft }) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
          const runs = yield* AutomationRuns.AutomationRuns;
          const pause =
            by === "a bot"
              ? runs.pauseForBot(id, { botId: BotId.make("hugo"), name: "Hugo" })
              : Effect.as(runs.setEnabled({ id, enabled: false }), true);
          issuesAt("2026-12-23T09:01:00.000Z", 0, 45);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          yield* at("2026-12-23T09:05:00.000Z");
          if (draft !== "") {
            yield* (yield* SqlClient.SqlClient)`UPDATE automations SET draft_json = '{}'`;
          }
          yield* runs.setEnabled({ id, enabled: true });
          yield* running(id, 2);
          assert.isTrue(yield* pause);
          assert.deepStrictEqual(harness.cancelled.toSorted(), ["held-0", "held-1"]);
          assert.deepInclude(yield* listed, { heldStarts: 25, pausedByPerson: true });
          issuesAt("2026-12-23T09:06:00.000Z", 45, 3);
          yield* sweepFor("2026-12-23T09:07:00.000Z", 2);
          assert.strictEqual((yield* listed)?.heldStarts, 25);
          assert.lengthOf(harness.started, 20);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("a bot's pause leaves one that paused by itself keeping what comes", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 2);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.isFalse(yield* runs.pauseForBot(id, { botId: BotId.make("hugo"), name: "Hugo" }));
        issuesAt("2026-12-23T09:04:30.000Z", 2, 2);
        yield* sweepFor("2026-12-23T09:05:00.000Z", 2);
        assert.strictEqual((yield* listed)?.heldStarts, 4);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts nothing on what came after a pause made while it was reading", () =>
    Effect.gen(function* () {
      const { started, gate, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* runs.sweep;
        const arrive = (key: string, createdAt: string) =>
          tracker.issues.push(issueOf({ key, createdAt }));
        arrive("0", "2026-12-23T09:01:00.000Z");
        arrive("1", "2026-12-23T09:01:01.000Z");
        gate.entered = yield* Deferred.make<void>();
        gate.open = yield* Deferred.make<void>();
        yield* at("2026-12-23T09:02:00.000Z");
        const reading = yield* Effect.forkChild(runs.sweep);
        yield* Deferred.await(gate.entered);
        // What a person's pause does first, before the start under way lets go of the lock.
        yield* (yield* Automations.Automations).setEnabled({ id, enabled: false });
        yield* (yield* AutomationInbox.AutomationInbox).forgetWatch(id);
        yield* Deferred.succeed(gate.open, undefined);
        yield* Fiber.join(reading);
        delete gate.entered;
        delete gate.open;
        assert.deepStrictEqual(startedOn(started), [0]);
        arrive("2", "2026-12-23T09:04:00.000Z");
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), [0]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("leaves nothing behind once it is deleted", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 2);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* runs.delete({ id });
        issuesAt("2026-12-23T09:04:00.000Z", 2, 2);
        harness.tracker.listings.length = 0;
        yield* sweepFor("2026-12-23T09:05:00.000Z", 2);
        assert.lengthOf(harness.started, 0);
        assert.lengthOf(harness.tracker.listings, 0);
        assert.lengthOf(yield* sql`SELECT 1 FROM automation_held_starts`, 0);
        assert.isUndefined(yield* (yield* AutomationInbox.AutomationInbox).watch(id));
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.each([2, 205])(
    "with %i starts kept, published on another project, starts on that one's issues alone",
    (kept) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
          const automations = yield* Automations.Automations;
          const runs = yield* AutomationRuns.AutomationRuns;
          const elsewhere = (key: number, createdAt: string) =>
            harness.tracker.issues.push(
              issueOf({ key: String(key), createdAt, project: "project-2" }),
            );
          elsewhere(500, "2026-12-23T09:01:00.000Z");
          issuesAt("2026-12-23T09:01:00.000Z", 0, kept);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          assert.strictEqual((yield* listed)?.heldStarts, Math.min(kept, 200));
          const { draft } = yield* automations.find({ id });
          const { revision } = (yield* automations.updateDraft({
            id,
            graph: { ...draft.graph, trigger: opened("project-2") },
            revision: draft.revision,
          })).draft ?? { revision: -1 };
          yield* at("2026-12-23T09:04:00.000Z");
          yield* runs.publish({ id, baseVersion: 1, revision }, false);
          elsewhere(501, "2026-12-23T09:05:00.000Z");
          issuesAt("2026-12-23T09:05:00.000Z", 300, 1);
          yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
          yield* runs.setEnabled({ id, enabled: true });
          yield* sweepFor("2026-12-23T09:08:00.000Z", 2);
          assert.deepStrictEqual(startedOn(harness.started), [501]);
          assert.strictEqual((yield* listed)?.heldStarts, 0);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("loses nothing and starts nothing twice when the server restarts meanwhile", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      const { id, issuesAt } = yield* pausedBot(harness.tracker).pipe(
        Effect.provide(harness.layer),
      );
      yield* Effect.gen(function* () {
        const inbox = yield* AutomationInbox.AutomationInbox;
        const marked = yield* inbox.watch(id);
        assert.isDefined(marked);
        issuesAt("2026-12-23T09:01:00.000Z", 0, 2);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        // Stopped once it kept them, before it noted how far it had read.
        for (const [source, mark] of (yield* inbox.watch(id))?.sources ?? []) {
          yield* inbox.moveSource(id, 1, source, mark, marked.sources.get(source)!);
        }
      }).pipe(Effect.provide(harness.layer));
      issuesAt("2026-12-23T09:04:00.000Z", 2, 2);
      yield* sweepFor("2026-12-23T09:05:00.000Z", 1).pipe(Effect.provide(harness.layer));
      issuesAt("2026-12-23T09:07:00.000Z", 4, 1);
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:08:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:09:00.000Z", 1);
      }).pipe(Effect.provide(harness.layer));
      assert.deepStrictEqual(startedOn(harness.started), numbers(0, 5));
    }),
  );

  it.effect("reads its project no more often than an active one", () =>
    Effect.gen(function* () {
      const readsWhile = (paused: boolean) =>
        Effect.gen(function* () {
          const harness = yield* setup({ recordRuns: true });
          return yield* Effect.gen(function* () {
            const { listed, issuesAt } = yield* pausedBot(harness.tracker);
            const sql = yield* SqlClient.SqlClient;
            if (!paused) yield* sql`DELETE FROM workflow_runs`;
            issuesAt("2026-12-23T09:01:00.000Z", 0, 1);
            yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
            assert.strictEqual((yield* listed)?.enabled, !paused);
            harness.tracker.listings.length = 0;
            yield* sweepFor("2026-12-23T09:04:00.000Z", 10);
            return harness.tracker.listings.length;
          }).pipe(Effect.provide(harness.layer));
        });
      const active = yield* readsWhile(false);
      assert.isAbove(active, 0);
      assert.strictEqual(yield* readsWhile(true), active);
    }),
  );

  it.effect("keeps two hundred at most, and reads the rest once there is room", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 205);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.deepStrictEqual(
          [(yield* listed)?.heldStarts, (yield* listed)?.heldFull],
          [200, true],
        );
        // Nothing is lost, so nothing is said missed; nor is anything read for nothing.
        assert.lengthOf(
          (yield* events).filter((event) => event.kind === "missed"),
          0,
        );
        harness.tracker.listings.length = 0;
        yield* sweepFor("2026-12-23T09:04:00.000Z", 5);
        assert.lengthOf(harness.tracker.listings, 0);
        yield* at("2026-12-23T09:10:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:11:00.000Z", 60 * 11);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 205));
        assert.deepStrictEqual(
          [(yield* listed)?.enabled, (yield* listed)?.heldStarts, (yield* listed)?.heldFull],
          [true, 0, undefined],
        );
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("turned on without what it kept, drops what it had no room for too", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        // More came at the same moment than one page holds: only the time tells them from new ones.
        harness.tracker.clock.said = true;
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 205);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T09:10:00.000Z");
        yield* runs.setEnabled({ id, enabled: true, held: "drop" });
        issuesAt("2026-12-23T09:11:00.000Z", 205, 1);
        yield* sweepFor("2026-12-23T09:12:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started), [205]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("the starts a bot step's automation kept, once it is on again", () => {
  /** Another with a bot step, on all along. */
  const activeBot = Effect.fnUntraced(function* (trigger: AutomationGraph["trigger"]) {
    const automations = yield* Automations.Automations;
    const runs = yield* AutomationRuns.AutomationRuns;
    const { id } = yield* automations.create({
      name: "Relance",
      graph: {
        trigger,
        steps: [{ id: "sort", title: "", type: "bot", bot: "bot-1", brief: [{ text: "Trie" }] }],
        links: [{ from: "trigger", to: "sort" }],
      },
    });
    yield* automations.publish({ id, baseVersion: null, revision: 0 });
    yield* runs.setEnabled({ id, enabled: true });
    return id;
  });
  /** `count` ended runs of `id` every `minutes` from `from`, `times` over. */
  const startsEvery = Effect.fnUntraced(function* (
    id: AutomationId,
    from: string,
    minutes: number,
    count: number,
    times: number,
  ) {
    const sql = yield* SqlClient.SqlClient;
    for (let index = 0; index < count * times; index++) {
      const startedAt = DateTime.formatIso(
        DateTime.add(DateTime.makeUnsafe(from), { minutes: Math.floor(index / count) * minutes }),
      );
      const runId = `run-${id}-${from}-${index}`;
      yield* sql`
        INSERT INTO workflow_runs (
          run_id, workflow, version, engine_tag, idempotency_key, title, status,
          started_at, updated_at, ended_at
        ) VALUES (
          ${runId}, ${Automations.workflowName(id)}, 1, 'tag', ${runId}, 'run', 'succeeded',
          ${startedAt}, ${startedAt}, ${startedAt}
        )
      `;
    }
  });
  const hourly = (sql: SqlClient.SqlClient, id?: AutomationId) =>
    Effect.map(
      sql<{ readonly most: number }>`
        SELECT MAX((
          SELECT COUNT(*) FROM workflow_runs other
          WHERE other.run_id LIKE 'run-%' AND other.started_at <= run.started_at
            AND (${id === undefined ? 1 : 0} OR other.workflow = run.workflow)
            AND other.started_at > strftime('%Y-%m-%dT%H:%M:%fZ', run.started_at, '-1 hour')
        )) AS most FROM workflow_runs run WHERE run.run_id LIKE 'run-%'
          AND (${id === undefined ? 1 : 0} OR run.workflow = ${id === undefined ? "" : Automations.workflowName(id)})
      `,
      ([row]) => row?.most ?? 0,
    );

  it.effect("all go after one click, twenty an hour, then what came behind them", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      const { id, issuesAt } = yield* pausedBot(harness.tracker).pipe(
        Effect.provide(harness.layer),
      );
      const listed = Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        return (yield* runs.list).automations.find((each) => each.id === id);
      });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 70);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.isUndefined((yield* listed)?.releasing);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        assert.lengthOf(harness.started, 20);
        assert.deepInclude(yield* listed, {
          enabled: true,
          heldStarts: 50,
          // Forty bot starts here in the hour, those that paused it included: no time is told.
          releasing: { perHour: 20 },
        });
        // What comes meanwhile waits behind.
        issuesAt("2026-12-23T09:10:00.000Z", 70, 12);
        yield* sweepFor("2026-12-23T09:11:00.000Z", 60);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 40));
        assert.deepInclude(yield* listed, {
          heldStarts: 42,
          releasing: { perHour: 20, lastAt: "2026-12-23T13:05:30.000Z" },
        });
      }).pipe(Effect.provide(harness.layer));
      // Restarted, it goes on from there.
      yield* Effect.gen(function* () {
        yield* sweepFor("2026-12-23T10:12:00.000Z", 60 * 4);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 82));
        assert.isAtMost(yield* hourly(yield* SqlClient.SqlClient), 20);
        assert.deepInclude(yield* listed, { enabled: true, heldStarts: 0 });
        // Twenty went in the last hour: the next one starts all the same, and as many as ever.
        issuesAt("2026-12-23T14:13:00.000Z", 82, 20);
        yield* sweepFor("2026-12-23T14:13:30.000Z", 2);
        assert.lengthOf(harness.started, 102);
        assert.isTrue((yield* listed)?.enabled);
        issuesAt("2026-12-23T14:16:00.000Z", 102, 1);
        yield* sweepFor("2026-12-23T14:16:30.000Z", 1);
        assert.deepInclude(yield* listed, { enabled: false, heldStarts: 1 });
        assert.lengthOf(harness.started, 102);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.each([1, 5, 19, 20, 21, 200])(
    "stop after one click when each one makes another (%i of them)",
    (count) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { id, listed, issuesAt } = yield* pausedBot(harness.tracker);
          const runs = yield* AutomationRuns.AutomationRuns;
          issuesAt("2026-12-23T09:01:00.000Z", 0, count);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          yield* at("2026-12-23T09:05:00.000Z");
          yield* runs.setEnabled({ id, enabled: true });
          let made = 0;
          let minute = 0;
          const from = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-23T09:05:00.000Z"));
          for (; minute < 24 * 60 && (yield* listed)?.enabled === true; minute++) {
            const now = from + minute * 60_000;
            issuesAt(
              DateTime.formatIso(DateTime.makeUnsafe(now)),
              count + made,
              harness.started.length - made,
            );
            made = harness.started.length;
            yield* TestClock.setTime(now + 30_000);
            yield* runs.sweep;
          }
          assert.isFalse((yield* listed)?.enabled, "it never stops");
          assert.isAtMost(harness.started.length, count * 2 + 40);
          assert.deepStrictEqual(startedOn(harness.started), numbers(0, harness.started.length));
          assert.isAbove((yield* listed)?.heldStarts ?? 0, 0);
          const [last] = (yield* runs.events({ id })).events;
          assert.strictEqual(last?.kind, "cancelled");
          assert.strictEqual(last?.about?.code, count > 20 ? "tooManyMeanwhile" : "tooManyStarts");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("share the hour between automations, and leave some to the others", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const three = [
          yield* pausedBot(harness.tracker),
          yield* pausedBot(harness.tracker),
          yield* pausedBot(harness.tracker),
        ];
        three[0]!.issuesAt("2026-12-23T09:01:00.000Z", 0, 45);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T11:00:00.000Z");
        for (const { id } of three) yield* runs.setEnabled({ id, enabled: true });
        const startsOf = (id: AutomationId) =>
          harness.started.filter(({ key }) => key.includes(id)).length;
        assert.deepStrictEqual(
          three.map(({ id }) => startsOf(id)),
          [20, 20, 0],
        );
        // Held back by the others and not by its own pace, the last one says no time.
        const { automations: all } = yield* runs.list;
        assert.deepStrictEqual(all.find((each) => each.id === three[2]!.id)?.releasing, {
          perHour: 20,
        });
        // It goes one at a time meanwhile, then has as much of the next hour as the two others.
        yield* sweepFor("2026-12-23T11:00:30.000Z", 58);
        assert.strictEqual(startsOf(three[2]!.id), 5);
        yield* sweepFor("2026-12-23T11:59:30.000Z", 3);
        assert.isAtLeast(startsOf(three[2]!.id), 15);
        yield* sweepFor("2026-12-23T12:03:00.000Z", 60 * 4);
        assert.deepStrictEqual(
          three.map(({ id }) => startsOf(id)),
          [45, 45, 45],
        );
        assert.isAtMost(yield* hourly(sql), 45);
        for (const { listed } of three) assert.isTrue((yield* listed)?.enabled);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.each([1, 3, 8])(
    "of %i automations all go within a day, within the hour's limits, and pause no other",
    (count) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        const from = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-23T11:00:00.000Z"));
        const isoAt = (minute: number) =>
          DateTime.formatIso(DateTime.makeUnsafe(from + minute * 60_000));
        let key = 0;
        const comes = (project: string, at: string) =>
          harness.tracker.issues.push(
            issueOf({ key: String(key++), createdAt: at, updatedAt: at, project }),
          );
        const ids = yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const paused: Array<AutomationId> = [];
          for (let index = 0; index < count; index++) {
            const project = `kept-${index}`;
            paused.push((yield* pausedBot(harness.tracker, opened(project), "parallel")).id);
            for (const _ of numbers(0, 45)) comes(project, "2026-12-23T09:01:00.000Z");
          }
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          // Three others, on all along, on an issue every ten minutes each.
          yield* at("2026-12-23T10:59:00.000Z");
          for (let index = 0; index < 3; index++) {
            yield* activeBot(opened(`active-${index}`));
          }
          yield* runs.sweep;
          yield* at(isoAt(0));
          for (const id of paused) yield* runs.setEnabled({ id, enabled: true });
          return paused;
        }).pipe(Effect.provide(harness.layer));
        // Restarted every eight hours, it goes on from there.
        for (const hours of [0, 8, 16]) {
          yield* Effect.gen(function* () {
            const runs = yield* AutomationRuns.AutomationRuns;
            for (let minute = hours * 60; minute < (hours + 8) * 60; minute++) {
              if (minute % 10 < 3) comes(`active-${minute % 10}`, isoAt(minute));
              yield* TestClock.setTime(from + minute * 60_000 + 30_000);
              yield* runs.sweep;
            }
          }).pipe(Effect.provide(harness.layer));
        }
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const sql = yield* SqlClient.SqlClient;
          assert.deepStrictEqual(startedOn(harness.started).toSorted(byNumber), numbers(0, key));
          assert.isAtMost(yield* hourly(sql), 60);
          for (const id of ids) assert.isAtMost(yield* hourly(sql, id), 20);
          for (const each of (yield* runs.list).automations) {
            assert.deepInclude(each, { enabled: true, heldStarts: 0 });
          }
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("go one every twelve minutes when the others leave little room, restarts or not", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      const minuteOf = (minute: number) =>
        DateTime.formatIso(
          DateTime.add(DateTime.makeUnsafe("2026-12-23T11:00:00.000Z"), { minutes: minute }),
        );
      const releasingOf = (id: AutomationId) =>
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          return (yield* runs.list).automations.find((each) => each.id === id)?.releasing;
        });
      const startsOf = (id: AutomationId) =>
        harness.started.filter(({ key }) => key.includes(id)).length;
      const { first, second, busy } = yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const one = yield* pausedBot(harness.tracker);
        const two = yield* pausedBot(harness.tracker);
        one.issuesAt("2026-12-23T09:01:00.000Z", 0, 30);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        const other = yield* activeBot(opened("project-2"));
        // Forty-five an hour, as three others would.
        yield* startsEvery(other, minuteOf(-60), 4, 3, 15);
        yield* at("2026-12-23T10:59:30.000Z");
        yield* runs.setEnabled({ id: one.id, enabled: true });
        yield* runs.setEnabled({ id: two.id, enabled: true });
        assert.lengthOf(harness.started, 0);
        return { first: one.id, second: two.id, busy: other };
      }).pipe(Effect.provide(harness.layer));
      // Started again every four minutes, it makes no burst of them, and each has its turn.
      for (const index of numbers(0, 15)) {
        yield* Effect.gen(function* () {
          yield* startsEvery(busy, minuteOf(index * 4), 1, 3, 1);
          yield* sweepFor(minuteOf(index * 4), 3);
          assert.strictEqual(harness.started.length, Math.floor(index / 3) + 1);
          // What decides is the others, so no time is told.
          for (const id of [first, second]) {
            assert.deepStrictEqual(yield* releasingOf(id), { perHour: 20 });
          }
        }).pipe(Effect.provide(harness.layer));
      }
      assert.deepStrictEqual([startsOf(first), startsOf(second)].toSorted(byNumber), [2, 3]);
      // Full, nothing goes, and it says so.
      yield* Effect.gen(function* () {
        yield* startsEvery(busy, minuteOf(60), 1, 30, 1);
        yield* sweepFor(minuteOf(60), 15);
        assert.lengthOf(harness.started, 5);
        assert.deepStrictEqual(yield* releasingOf(first), { perHour: 20, machineFull: 60 });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("leave an active one at the machine's limit waiting for room, never paused", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const three = [
          yield* pausedBot(harness.tracker, opened("project-1"), "parallel"),
          yield* pausedBot(harness.tracker, opened("project-1"), "parallel"),
        ];
        three[0]!.issuesAt("2026-12-23T09:01:00.000Z", 0, 20);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        const busy = yield* activeBot(opened("project-2"));
        const active = yield* activeBot(opened("project-3"));
        yield* runs.sweep;
        yield* at("2026-12-23T11:00:00.000Z");
        for (const { id } of three) yield* runs.setEnabled({ id, enabled: true });
        assert.lengthOf(harness.started, 40);
        yield* startsEvery(busy, "2026-12-23T11:01:00.000Z", 1, 20, 1);
        for (const index of numbers(0, 3)) {
          harness.tracker.issues.push(
            issueOf({
              key: String(100 + index),
              createdAt: "2026-12-23T11:02:00.000Z",
              updatedAt: "2026-12-23T11:02:00.000Z",
              project: "project-3",
            }),
          );
        }
        yield* sweepFor("2026-12-23T11:02:30.000Z", 5);
        const line = Effect.map(runs.list, ({ automations: all }) =>
          all.find((each) => each.id === active),
        );
        assert.lengthOf(harness.started, 40);
        assert.deepInclude(yield* line, { enabled: true, heldStarts: 3 });
        yield* sweepFor("2026-12-23T12:00:30.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started.slice(40)), [100, 101, 102]);
        assert.deepInclude(yield* line, { enabled: true, heldStarts: 0 });
        assert.isAtMost(yield* hourly(sql), 60);
        // Sixty that nobody asked for still pause it.
        yield* startsEvery(busy, "2026-12-23T13:10:00.000Z", 1, 60, 1);
        harness.tracker.issues.push(
          issueOf({
            key: "103",
            createdAt: "2026-12-23T13:11:00.000Z",
            updatedAt: "2026-12-23T13:11:00.000Z",
            project: "project-3",
          }),
        );
        yield* sweepFor("2026-12-23T13:11:30.000Z", 1);
        assert.deepInclude(yield* line, { enabled: false, heldStarts: 1 });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  /** Cancels a run as the engine does: its cleanup is written as a step of its own. */
  const cancelRun = Effect.fnUntraced(function* (runId: string) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE workflow_runs SET status = 'cancelled' WHERE run_id = ${runId}`;
    yield* sql`
      INSERT INTO workflow_steps (run_id, name, kind, status, attempts, started_at)
      SELECT run_id, 'onEnd', 'step', 'completed', 1, started_at FROM workflow_runs
      WHERE run_id = ${runId}
    `;
  });

  it.effect.each([
    { name: "by the hour of the machine", backlog: 0, cancelled: 60, started: 1 },
    // Sixty that had waited long are no loop: it waits for room, and is not paused.
    { name: "as a loop beside a full hour", backlog: 60, cancelled: 15, started: 0 },
  ])(
    "count no run of another cancelled before its first step, $name",
    ({ backlog, cancelled, started }) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          const sql = yield* SqlClient.SqlClient;
          yield* at("2026-12-23T11:00:00.000Z");
          const busy = yield* activeBot(opened("project-1"));
          const active = yield* activeBot(opened("project-2"));
          yield* runs.sweep;
          yield* startsEvery(busy, "2026-12-23T11:01:00.000Z", 1, backlog, 1);
          yield* sql`
            INSERT INTO automation_released_starts (
              automation_id, start_key, held_at, made_at, catching_up, shared
            )
            SELECT ${busy}, idempotency_key, '2026-12-23T08:00:00.000Z', started_at, 0, 0
            FROM workflow_runs
          `;
          const queued = "2026-12-23T11:02:00.000Z";
          yield* startsEvery(busy, queued, 1, cancelled, 1);
          for (const index of numbers(0, cancelled)) {
            const runId = `run-${busy}-${queued}-${index}`;
            yield* sql`
              INSERT INTO workflow_steps (run_id, name, kind, status, attempts, started_at)
              VALUES (${runId}, 'queue', 'queue', 'failed', 1, ${queued})
            `;
            yield* cancelRun(runId);
          }
          const createdAt = "2026-12-23T11:03:00.000Z";
          harness.tracker.issues.push(
            issueOf({ key: "0", createdAt, updatedAt: createdAt, project: "project-2" }),
          );
          yield* sweepFor("2026-12-23T11:03:30.000Z", 1);
          assert.lengthOf(harness.started, started);
          assert.deepInclude(
            (yield* runs.list).automations.find((each) => each.id === active),
            { enabled: true, heldStarts: 1 - started },
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("of two turned on at once take one place left in their share once", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const one = yield* pausedBot(harness.tracker);
        const two = yield* pausedBot(harness.tracker);
        one.issuesAt("2026-12-23T09:01:00.000Z", 0, 1);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        const busy = yield* activeBot(opened("project-2"));
        yield* startsEvery(busy, "2026-12-23T10:30:00.000Z", 1, 39, 1);
        yield* at("2026-12-23T11:00:00.000Z");
        const entered = yield* Deferred.make<void>();
        const open = yield* Deferred.make<void>();
        Object.assign(harness.gate, { entered, open });
        const first = yield* Effect.forkChild(runs.setEnabled({ id: one.id, enabled: true }));
        yield* Deferred.await(entered);
        // The first one's start is made just after the second read the hour's.
        harness.gate.counting = Deferred.succeed(open, undefined).pipe(
          Effect.andThen(Fiber.join(first)),
          Effect.orDie,
          Effect.asVoid,
        );
        yield* runs.setEnabled({ id: two.id, enabled: true });
        assert.isUndefined(harness.gate.counting);
        assert.lengthOf(harness.started, 1);
        assert.strictEqual((yield* two.listed)?.heldStarts, 1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  /**
   * `loops` automations whose starts each make one in the next, from `tokens` first ones, two hours
   * after `kept` starts of others began to go, while five more start `others` times an hour. Each
   * of `bursts` comes at once for one more, just after that click. `cancelling`: each run of the
   * loop is cancelled once it made the next.
   */
  const loopBeside = Effect.fnUntraced(function* (given: {
    readonly loops: number;
    readonly tokens: number;
    readonly others: number;
    readonly kept: ReadonlyArray<number>;
    readonly bursts?: ReadonlyArray<number>;
    readonly cancelling?: boolean;
    readonly hours: number;
  }) {
    const bursts = given.bursts ?? [];
    const harness = yield* setup({ recordRuns: true });
    return yield* Effect.gen(function* () {
      const runs = yield* AutomationRuns.AutomationRuns;
      const projects: Array<string> = [];
      const comes = (project: string, at: string) => {
        const key = String(projects.length);
        projects.push(project);
        harness.tracker.issues.push(issueOf({ key, createdAt: at, updatedAt: at, project }));
      };
      const kept: Array<AutomationId> = [];
      for (const [index, count] of given.kept.entries()) {
        kept.push((yield* pausedBot(harness.tracker, opened(`kept-${index}`), "parallel")).id);
        for (const _ of numbers(0, count)) comes(`kept-${index}`, "2026-12-23T09:01:00.000Z");
      }
      if (kept.length === 0) yield* runMigrations();
      else yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
      const from = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-23T12:00:00.000Z"));
      yield* TestClock.setTime(from - 60_000);
      const loops: Array<AutomationId> = [];
      for (const index of numbers(0, given.loops)) {
        loops.push(yield* activeBot(opened(`loop-${index}`)));
      }
      const others: Array<AutomationId> = [];
      for (const index of numbers(0, 5)) others.push(yield* activeBot(opened(`other-${index}`)));
      for (const index of bursts.keys()) others.push(yield* activeBot(opened(`burst-${index}`)));
      yield* runs.sweep;
      yield* TestClock.setTime(from);
      for (const id of kept) yield* runs.setEnabled({ id, enabled: true });
      const pausedOf = (ids: ReadonlyArray<AutomationId>) =>
        Effect.map(
          runs.list,
          (listed) =>
            listed.automations.filter((each) => ids.includes(each.id) && !each.enabled).length,
        );
      let seen = 0;
      let came = 0;
      let made = 0;
      let stoppedAfter: number | null = null;
      for (let minute = 1; minute <= given.hours * 60; minute++) {
        const now = from + minute * 60_000;
        const at = DateTime.formatIso(DateTime.makeUnsafe(now - 30_000));
        if (minute === 120)
          for (const token of numbers(0, given.tokens)) comes(`loop-${token % given.loops}`, at);
        if (minute === 2) {
          for (const [index, count] of bursts.entries()) {
            for (const _ of numbers(0, count)) comes(`burst-${index}`, at);
          }
        }
        const started = startedOn(harness.started);
        for (; seen < started.length; seen++) {
          const [kind, index] = projects[started[seen]!]!.split("-");
          if (kind !== "loop") continue;
          made++;
          if (given.cancelling === true) yield* cancelRun(`run-${seen + 1}`);
          comes(`loop-${(Number(index) + 1) % given.loops}`, at);
        }
        for (; came < (minute * given.others) / 60; came++) comes(`other-${came % 5}`, at);
        yield* TestClock.setTime(now);
        yield* runs.sweep;
        if ((yield* pausedOf(loops)) > 0) {
          stoppedAfter = minute - 120;
          break;
        }
      }
      const events = yield* Effect.forEach(loops, (id) => runs.events({ id }));
      return {
        stoppedAfter,
        made,
        othersPaused: yield* pausedOf(others),
        keptPaused: yield* pausedOf(kept),
        about: events.flatMap(({ events: [last] }) =>
          last?.kind === "cancelled" ? [last.about] : [],
        ),
        hourly: yield* hourly(yield* SqlClient.SqlClient),
      };
    }).pipe(Effect.provide(harness.layer));
  });

  const isStopped = (seen: Effect.Success<ReturnType<typeof loopBeside>>, within: number) => {
    assert.isNotNull(seen.stoppedAfter, "it never stops");
    assert.isAtMost(seen.stoppedAfter!, within);
    assert.isAtMost(seen.hourly, 60);
  };

  it.effect.each([
    { loops: 2, tokens: 1, others: 30, kept: [200] },
    { loops: 2, tokens: 4, others: 30, kept: [45] },
    { loops: 1, tokens: 1, others: 45, kept: [200] },
    { loops: 2, tokens: 4, others: 30, kept: [] },
    { loops: 2, tokens: 4, others: 30, kept: [], cancelling: true },
  ])(
    "keep no loop from being stopped: $loops from $tokens, $others an hour beside, $kept kept",
    (given) =>
      Effect.gen(function* () {
        const seen = yield* loopBeside({ ...given, hours: 6 });
        isStopped(seen, 75);
        assert.isAtMost(seen.made, 45);
      }),
  );

  // The starts that went at once with the click leave the hour together, and others wait for room.
  it.effect.each([0, 20, 30, 35, 39, 41, 45, 55])(
    "of three automations keep no loop from being stopped with %i an hour beside",
    (others) =>
      Effect.gen(function* () {
        const kept = [200, 200, 200];
        isStopped(yield* loopBeside({ loops: 2, tokens: 4, others, kept, hours: 5 }), 90);
      }),
  );

  it.effect.each([
    { loops: 4, tokens: 2, bursts: [195] },
    { loops: 4, tokens: 2, bursts: [60] },
    { loops: 3, tokens: 3, bursts: [100, 100] },
    { loops: 2, tokens: 2, bursts: [195, 195] },
  ])("nor do bursts of $bursts that wait for room beside a loop of $loops", (given) =>
    Effect.gen(function* () {
      isStopped(yield* loopBeside({ ...given, others: 1, kept: [20, 20], hours: 5 }), 90);
    }),
  );

  it.effect.each([
    { others: 20, kept: [200] },
    { others: 39, kept: [200] },
    { others: 30, kept: [200, 200, 200] },
    { others: 39, kept: [200, 200, 200] },
    { others: 45, kept: [200, 200, 200] },
    { others: 20, kept: [20, 20], bursts: [195] },
    { others: 5, kept: [20, 20], bursts: [195, 195] },
    { others: 1, kept: [20, 20], bursts: [195, 195, 195] },
  ])("pause nothing with no loop: $others an hour beside, $kept kept, bursts of $bursts", (given) =>
    Effect.gen(function* () {
      const seen = yield* loopBeside({ loops: 0, tokens: 0, ...given, hours: 8 });
      assert.deepInclude(seen, { othersPaused: 0, keptPaused: 0 });
      assert.isAtMost(seen.hourly, 60);
    }),
  );

  it.effect("go first when it skips while it runs, and what comes during a run is skipped", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: "open" });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const { id, listed } = yield* pausedBot(
          harness.tracker,
          { type: "interval", everyMinutes: 10 },
          "skip",
        );
        const from = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-23T09:01:00.000Z"));
        const most: Array<number> = [];
        for (let tick = 0; tick < 24 * 120; tick++) {
          const now = from + tick * 30_000;
          yield* TestClock.setTime(now);
          // Each run lasts longer than its interval.
          const ended = DateTime.formatIso(DateTime.makeUnsafe(now - 15 * 60_000));
          yield* sql`
            UPDATE workflow_runs SET ended_at = ${ended}
            WHERE ended_at IS NULL AND started_at <= ${ended}
          `;
          yield* runs.sweep;
          if (tick === 30) {
            assert.deepInclude(yield* listed, { enabled: false, heldStarts: 1 });
            // Turned on again while a run goes on.
            yield* running(id, 1);
            yield* sql`
              UPDATE workflow_runs SET started_at = ${DateTime.formatIso(DateTime.makeUnsafe(now))}
              WHERE run_id = 'held-0'
            `;
            yield* runs.setEnabled({ id, enabled: true });
          }
          if (tick > 30) most.push((yield* listed)?.heldStarts ?? 0);
        }
        assert.isAtMost(Math.max(...most), 1);
        assert.deepInclude(yield* listed, { enabled: true, heldStarts: 0 });
        assert.isAbove(harness.started.length, 60);
        assert.deepStrictEqual(
          (yield* events).filter(({ kind }) => kind === "cancelled"),
          [{ kind: "cancelled", count: 1 }],
        );
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("go though a run is paused on a failure, as those queued would", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        yield* running(id, 1);
        yield* sql`UPDATE workflow_runs SET status = 'paused' WHERE run_id = 'held-0'`;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 5);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 5));
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("wait for the run going on, so a pause meanwhile cancels none of them", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: "open" });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 5);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:05:30.000Z", 3);
        assert.deepStrictEqual(startedOn(harness.started), [0]);
        yield* runs.setEnabled({ id, enabled: false });
        assert.deepStrictEqual(harness.cancelled, []);
        assert.deepInclude(yield* listed, { heldStarts: 4, pausedByPerson: true });
        yield* endRuns;
        yield* sweepFor("2026-12-23T09:10:00.000Z", 5);
        assert.lengthOf(harness.started, 1);
        yield* runs.setEnabled({ id, enabled: true });
        for (const minute of numbers(16, 5)) {
          yield* endRuns;
          yield* sweepFor(`2026-12-23T09:${minute}:00.000Z`, 0);
        }
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 5));
        assert.deepInclude(yield* listed, { enabled: true, heldStarts: 0 });
        // What came once it had caught up still stops when a person pauses it.
        yield* endRuns;
        issuesAt("2026-12-23T09:21:00.000Z", 5, 2);
        yield* sweepFor("2026-12-23T09:22:00.000Z", 1);
        yield* runs.setEnabled({ id, enabled: false });
        assert.lengthOf(harness.cancelled, 2);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("all gone, what comes within the hour waits for room instead of a pause", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 20);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        assert.lengthOf(harness.started, 20);
        issuesAt("2026-12-23T09:10:00.000Z", 20, 5);
        yield* sweepFor("2026-12-23T09:11:00.000Z", 50);
        assert.lengthOf(harness.started, 20);
        assert.deepInclude(yield* listed, { enabled: true, heldStarts: 5 });
        yield* sweepFor("2026-12-23T10:05:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 25));
        assert.deepInclude(yield* listed, { enabled: true, heldStarts: 0 });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("wait when a person pauses it, and go on once it is on again", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 45);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.notProperty(yield* listed, "pausedByPerson");
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* runs.setEnabled({ id, enabled: false });
        assert.deepInclude(yield* listed, { heldStarts: 25, pausedByPerson: true });
        issuesAt("2026-12-23T09:06:00.000Z", 45, 3);
        yield* sweepFor("2026-12-23T09:07:00.000Z", 120);
        assert.lengthOf(harness.started, 20);
        yield* at("2026-12-23T12:00:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T12:00:30.000Z", 61);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 45));
        assert.deepInclude(yield* listed, { enabled: true, heldStarts: 0 });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("let a run for real go once at once, never behind them", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 45);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        const tried = yield* triedRun({ id, item: "https://linear.app/atelier/issue/VEL-44" });
        yield* runs.runNow(tried, "test");
        assert.lengthOf(harness.started, 21);
        assert.strictEqual((yield* listed)?.heldStarts, 25);
        const again = yield* Effect.flip(runs.runNow(tried, "test"));
        assert.deepInclude(again, { _tag: "AutomationRunError", code: "tryUsed" });
        assert.lengthOf(harness.started, 21);
        assert.strictEqual((yield* listed)?.heldStarts, 25);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("go on with the version published meanwhile, and stop once it is deleted", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 70);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* republish(id, opened("project-1"));
        yield* sweepFor("2026-12-23T09:06:00.000Z", 61);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 40));
        assert.deepInclude(yield* listed, { enabled: true, heldStarts: 30 });
        yield* runs.delete({ id });
        yield* sweepFor("2026-12-23T10:08:00.000Z", 120);
        assert.lengthOf(harness.started, 40);
        const sql = yield* SqlClient.SqlClient;
        assert.lengthOf(yield* sql`SELECT 1 FROM automation_held_starts`, 0);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("say no time while no engine can start them, and lose nothing", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        const releasing = Effect.map(
          runs.list,
          ({ automations: all }) => all.find((each) => each.id === id)?.releasing,
        );
        issuesAt("2026-12-23T09:01:00.000Z", 0, 45);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.unregistered = true;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 90);
        assert.lengthOf(harness.started, 0);
        assert.deepStrictEqual(yield* releasing, { perHour: 20 });
        harness.failing.unregistered = false;
        yield* sweepFor("2026-12-23T10:40:00.000Z", 1);
        assert.deepStrictEqual(yield* releasing, {
          perHour: 20,
          lastAt: "2026-12-23T12:40:00.000Z",
        });
        yield* sweepFor("2026-12-23T10:42:00.000Z", 121);
        assert.deepStrictEqual(startedOn(harness.started), numbers(0, 45));
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("give up the one that fails for an hour, say so, and make the others", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.items = ["VEL-0"];
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 50);
        assert.lengthOf(harness.started, 0);
        assert.strictEqual((yield* listed)?.heldStarts, 3);
        yield* sweepFor("2026-12-23T09:57:00.000Z", 10);
        assert.deepStrictEqual(startedOn(harness.started), [1, 2]);
        // Both went together, which an outage that ends just then does too: the next one tells.
        assert.strictEqual((yield* listed)?.heldStarts, 1);
        issuesAt("2026-12-23T10:08:00.000Z", 3, 1);
        yield* sweepFor("2026-12-23T10:09:00.000Z", 2);
        assert.deepStrictEqual(startedOn(harness.started), [1, 2, 3]);
        assert.strictEqual((yield* listed)?.heldStarts, 0);
        const { events: said } = yield* runs.events({ id });
        assert.strictEqual(
          said.find((each) => each.about?.code === "gaveUp")?.about?.item?.name,
          "VEL-0",
        );
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("each source read on its own", () => {
  const web = (number: number, createdAt: string) => pullRequestOf({ number, createdAt });
  const api = (number: number, createdAt: string) =>
    pullRequestOf({ number, createdAt, repository: "acme/api" });
  const onPullRequests = { type: "pullRequestOpened", project: "project-1" } as const;
  const pullRequestsOf = (started: ReadonlyArray<Started>) =>
    started.map(({ key }) => /acme\/(.+)$/.exec(key)?.[1]);
  const lines = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly reason: string; readonly count: number }>`
      SELECT reason, count FROM automation_events ORDER BY event_id
    `;
    return rows.map(({ reason, count }) => (count === 1 ? reason : `${reason} x${count}`));
  });
  const down = "acme/api does not answer for project-1: what it holds starts once it is back.";
  const back = "acme/api answers again for project-1: what it held starts now.";

  it.effect("a repository down stops only its own, told once, then once it is back", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      tracker.repositories.push("acme/api");
      // Built anew for each part, as a server that restarts.
      const part = <A, E>(
        run: Effect.Effect<
          A,
          E,
          AutomationRuns.AutomationRuns | Automations.Automations | SqlClient.SqlClient
        >,
      ) => run.pipe(Effect.provide(layer));
      yield* part(
        Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T09:00:00.000Z");
          yield* automationWith(onPullRequests);
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        }),
      );
      tracker.muted.add("acme/api");
      tracker.pullRequests.push(
        api(7, "2026-12-23T09:02:00.000Z"),
        web(1, "2026-12-23T09:03:00.000Z"),
      );
      yield* part(sweepFor("2026-12-23T09:04:00.000Z", 2));
      assert.deepStrictEqual(pullRequestsOf(started), ["web/pull/1"]);
      yield* part(sweepFor("2026-12-23T09:07:00.000Z", 2));
      assert.deepStrictEqual(yield* part(lines), [down]);
      tracker.muted.delete("acme/api");
      yield* part(sweepFor("2026-12-23T10:00:00.000Z", 2));
      yield* part(sweepFor("2026-12-23T10:03:00.000Z", 2));
      assert.deepStrictEqual(pullRequestsOf(started), ["web/pull/1", "api/pull/7"]);
      assert.deepStrictEqual(yield* part(lines), [down, back]);
    }),
  );

  it.effect("a repository down while the other has nothing is told, not taken for empty", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        tracker.repositories.push("acme/api");
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(onPullRequests);
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.muted.add("acme/api");
        tracker.pullRequests.push(api(7, "2026-12-23T09:02:00.000Z"));
        yield* sweepFor("2026-12-23T09:03:00.000Z", 1);
        assert.deepStrictEqual(yield* lines, [down]);
        tracker.muted.delete("acme/api");
        yield* sweepFor("2026-12-23T09:05:00.000Z", 1);
        assert.deepStrictEqual(pullRequestsOf(started), ["api/pull/7"]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("keeps no address of what was looked at while another source is down", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
        tracker.muted.add("github");
        for (const minute of ["10", "20", "30"]) {
          const createdAt = `2026-12-23T09:${minute}:00.000Z`;
          tracker.issues.push(issueOf({ key: minute, createdAt }));
          yield* sweepFor(`2026-12-23T09:${minute}:30.000Z`, 1);
        }
        assert.lengthOf(started, 3);
        const linear = (yield* inbox.watch(id))?.sources.get("linear.app vel");
        assert.deepStrictEqual(linear?.marker, {
          at: "2026-12-23T09:30:00.000Z",
          ids: ["https://linear.app/atelier/issue/VEL-30"],
        });
        assert.deepStrictEqual(linear?.looked, []);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("cut between two pages, keeps only what it looked at, and looks at none twice", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"), "skip");
        yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
        const second = (index: number) =>
          DateTime.formatIso(
            DateTime.makeUnsafe(Date.parse("2026-12-23T09:10:00.000Z") + index * 1000),
          );
        for (let index = 0; index < 150; index++) {
          tracker.issues.push(issueOf({ key: String(index), createdAt: second(index) }));
        }
        tracker.failsPastFirst.add("linear");
        // A run is going on: the hundred it can read are turned down, once for all.
        yield* running(id, 1);
        yield* sweepFor("2026-12-23T09:20:00.000Z", 1);
        const looked = Effect.map(
          inbox.watch(id),
          (watch) => watch?.sources.get("linear.app vel")?.looked.length,
        );
        assert.strictEqual(yield* looked, 100);
        // One more comes in, and pushes another past the first page.
        tracker.issues.push(issueOf({ key: "150", createdAt: second(150) }));
        yield* sweepFor("2026-12-23T09:22:00.000Z", 1);
        assert.strictEqual(yield* looked, 101);
        yield* sql`DELETE FROM workflow_runs`;
        tracker.failsPastFirst.delete("linear");
        yield* sweepFor("2026-12-23T09:25:00.000Z", 2);
        assert.deepStrictEqual(startedOn(started).toSorted(byNumber), numbers(0, 50));
        assert.strictEqual(yield* looked, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  // Turned on at nine; its clock, ahead by so much, and whether its answers give it.
  it.effect.each([
    { name: "on time", skew: 0, said: false },
    { name: "late, and says so", skew: -10 * 60_000, said: true },
    { name: "ahead, and says so", skew: 10 * 60_000, said: true },
  ])("a service silent when turned on, its clock $name, starts from then", ({ skew, said }) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        Object.assign(tracker.clock, { skew, said });
        const inItsTime = (time: string) =>
          DateTime.formatIso(DateTime.makeUnsafe(Date.parse(`2026-12-23T${time}Z`) + skew));
        const github = (key: string, time: string) =>
          issueOf({ key, createdAt: inItsTime(time), tracker: "github" });
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.muted.add("github");
        tracker.issues.push(github("0", "08:57:00.000"));
        yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
        tracker.issues.push(github("1", "09:00:10.000"));
        yield* sweepFor("2026-12-23T09:01:00.000Z", 1);
        tracker.muted.delete("github");
        yield* sweepFor("2026-12-23T09:10:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), [1]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([-10 * 60_000, 0, 10 * 60_000])(
    "a project empty when turned on starts nothing on an old issue moved in (clock at %i)",
    (skew) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          Object.assign(tracker.clock, { skew, said: true });
          const inItsTime = (time: string) =>
            DateTime.formatIso(DateTime.makeUnsafe(Date.parse(`2026-12-23T${time}Z`) + skew));
          yield* at("2026-12-23T09:00:00.000Z");
          yield* automationWith(opened("project-1"));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          tracker.issues.push(
            issueOf({ key: "1", createdAt: inItsTime("08:58:00.000") }),
            issueOf({ key: "2", createdAt: inItsTime("09:01:30.000") }),
          );
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          assert.deepStrictEqual(startedOn(started), [2]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each([
    { has: "nothing", there: [] },
    { has: "only older ones", there: ["2026-01-01T00:00:00.000Z"] },
  ])(
    "a repository that does not say its time, with $has, starts nothing on an old issue moved in",
    ({ there }) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const github = (key: string, createdAt: string) =>
            tracker.issues.push(issueOf({ key, createdAt, tracker: "github" }));
          yield* at("2026-12-23T09:00:00.000Z");
          there.forEach((createdAt) => github("0", createdAt));
          yield* automationWith(opened("project-1"));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          github("1", "2026-06-01T00:00:00.000Z");
          github("2", "2026-12-23T09:02:00.000Z");
          yield* sweepFor("2026-12-23T09:03:00.000Z", 1);
          assert.deepStrictEqual(startedOn(started), [2]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each([-4 * 60_000, 0, 4 * 60_000])(
    "a repository that does not say its time starts on an issue created just after (clock at %i)",
    (skew) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T09:00:00.000Z");
          yield* automationWith(opened("project-1"));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
          tracker.issues.push(
            issueOf({
              key: "1",
              createdAt: tracked("2026-12-23T09:00:05.000Z", skew),
              tracker: "github",
            }),
          );
          yield* sweepFor("2026-12-23T09:01:00.000Z", 1);
          assert.deepStrictEqual(startedOn(started), [1]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each([
    { trigger: opened("project-1"), expected: [2] },
    { trigger: changedTo("Triage"), expected: [2] },
  ])("read by none when turned on, starts on what is created from then", (each) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(issueOf({ key: "1", createdAt: "2026-12-23T08:30:00.000Z" }));
        const id = yield* automationWith(each.trigger);
        yield* automations.setEnabled({ id, enabled: false });
        tracker.failing.reads = "Linear is down.";
        tracker.failing.trouble = "unavailable";
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:01:00.000Z", 1);
        tracker.issues.push(issueOf({ key: "2", createdAt: "2026-12-23T09:02:00.000Z" }));
        tracker.failing.reads = null;
        yield* sweepFor("2026-12-23T09:30:00.000Z", 2);
        assert.deepStrictEqual(startedOn(started), each.expected);
        const said = yield* lines;
        assert.strictEqual(
          said.filter((line) => line === "project-1 can be read again.").length,
          1,
        );
        assert.strictEqual(said.at(-1), "project-1 can be read again.");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("after an outage of all, says once that the project can be read again", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.failing.reads = "Linear is down.";
        yield* sweepFor("2026-12-23T09:02:00.000Z", 6);
        tracker.failing.reads = null;
        yield* sweepFor("2026-12-23T10:00:00.000Z", 5);
        const said = yield* lines;
        assert.strictEqual(said.at(-1), "project-1 can be read again.");
        assert.lengthOf(said, 2);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([onPullRequests, changedTo("Triage")])(
    "added after it was turned on, starts from there, not on what it had (%o)",
    (trigger) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T09:00:00.000Z");
          tracker.unlinked.add("github.com acme/api").add("github.com acme/web");
          tracker.repositories.push("acme/api");
          yield* automationWith(trigger);
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          const push = (key: number, createdAt: string) => {
            tracker.pullRequests.push(web(key, createdAt));
            tracker.issues.push(issueOf({ key: String(key), createdAt, tracker: "github" }));
          };
          push(1, "2026-12-23T09:10:00.000Z");
          yield* sweepFor("2026-12-23T09:20:00.000Z", 1);
          tracker.unlinked.clear();
          yield* sweepFor("2026-12-23T09:30:00.000Z", 1);
          push(2, "2026-12-23T09:32:00.000Z");
          yield* sweepFor("2026-12-23T09:33:00.000Z", 1);
          assert.deepStrictEqual(
            started.map(({ key }) => Number(/(?:VEL-|pull\/)(\d+)/.exec(key)?.[1])),
            [2],
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each([
    {
      name: "lost for a moment, starts what came meanwhile",
      reads: 1,
      away: "09:20",
      expected: [1, 2],
    },
    {
      name: "taken off, then added again, starts from there",
      reads: 65,
      away: "11:00",
      expected: [2],
    },
  ])("a source $name", ({ reads, away, expected }) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.unlinked.add("linear.app vel");
        tracker.issues.push(issueOf({ key: "1", createdAt: "2026-12-23T09:05:00.000Z" }));
        yield* sweepFor("2026-12-23T09:06:00.000Z", reads);
        tracker.unlinked.clear();
        yield* sweepFor(`2026-12-23T${away}:00.000Z`, 1);
        tracker.issues.push(
          issueOf({ key: "2", createdAt: `2026-12-23T${away.slice(0, 2)}:30:00.000Z` }),
        );
        yield* sweepFor(`2026-12-23T${away.slice(0, 2)}:31:00.000Z`, 1);
        assert.deepStrictEqual(startedOn(started), expected);
      }).pipe(Effect.provide(layer));
    }),
  );
});

describe.each([-8, 9])("a service that gives its dates in its own time zone (%i h)", (offset) => {
  const from = (time: string) => `2026-12-23T${time}:00.000Z`;
  /** The same moment, as that service writes it. */
  const local = (iso: string) => {
    const there = DateTime.formatIso(DateTime.makeUnsafe(Date.parse(iso) + offset * 3_600_000));
    return `${there.slice(0, -1)}${offset < 0 ? "-" : "+"}0${Math.abs(offset)}:00`;
  };
  const issue = (key: string, createdAt: string, updatedAt = createdAt, state = "Triage") =>
    issueOf({
      key,
      createdAt: local(createdAt),
      updatedAt: local(updatedAt),
      state,
      tracker: "github",
    });
  const old = "2026-06-01T00:00:00.000Z";

  it.effect.each([
    { has: "nothing", there: [] },
    { has: "older ones", there: [old, from("16:30")] },
  ])("starts on what is created once it is on, and not on an old one moved in ($has)", (each) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at(from("17:00"));
        each.there.forEach((createdAt, index) =>
          tracker.issues.push(issue(`9${index}`, createdAt)),
        );
        yield* automationWith(opened("project-1"));
        yield* sweepFor(from("17:00"), 1);
        tracker.issues.push(issue("1", old), issue("2", from("16:45")), issue("3", from("17:02")));
        yield* sweepFor(from("17:03"), 1);
        tracker.issues.push(issue("4", from("19:00")));
        yield* sweepFor(from("19:01"), 1);
        assert.deepStrictEqual(startedOn(started), [3, 4]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("down when turned on, starts what came since, and nothing it had", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at(from("17:00"));
        tracker.muted.add("github");
        tracker.issues.push(issue("1", from("16:30")));
        yield* automationWith(opened("project-1"));
        yield* sweepFor(from("17:00"), 1);
        tracker.issues.push(issue("2", from("17:02")));
        yield* sweepFor(from("17:03"), 1);
        tracker.muted.clear();
        yield* sweepFor(from("17:10"), 1);
        tracker.issues.push(issue("3", from("19:00")));
        yield* sweepFor(from("19:01"), 1);
        assert.deepStrictEqual(startedOn(started), [2, 3]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([opened("project-1"), changedTo("Triage")])(
    "a mark kept in it before the update loses nothing, and starts nothing twice (%o)",
    (trigger) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const sql = yield* SqlClient.SqlClient;
          yield* at(from("17:00"));
          tracker.issues.push(issue("0", old, old, "Backlog"));
          yield* automationWith(trigger);
          yield* sweepFor(from("17:00"), 1);
          tracker.issues.push(issue("1", from("17:02")), issue("2", from("17:04")));
          yield* sweepFor(from("17:05"), 1);
          assert.deepStrictEqual(startedOn(started), [1, 2]);
          // As the version before kept it, cut between two pages after looking at the second.
          const [first, second] = tracker.issues.slice(1).map(({ url }) => url);
          yield* sql`
            UPDATE automation_watch_sources SET marker_at = ${local(from("17:02"))},
              marker_ids_json = ${JSON.stringify([first])},
              looked_json = ${JSON.stringify([`${second}@${local(from("17:04"))}`])},
              known_at = ${local(from("17:00"))}
            WHERE source = 'github.com acme/web'
          `;
          // So that its mark alone keeps a changed issue from starting it again.
          yield* sql`DELETE FROM automation_matching`;
          yield* marksInUtc;
          tracker.issues.push(issue("3", from("17:06")));
          yield* sweepFor(from("17:07"), 1);
          assert.deepStrictEqual(startedOn(started), [1, 2, 3]);
          tracker.issues.push(issue("4", from("19:00")));
          yield* sweepFor(from("19:01"), 1);
          assert.deepStrictEqual(startedOn(started), [1, 2, 3, 4]);
        }).pipe(Effect.provide(layer));
      }),
  );
});

describe("what the history says of the sources of a project", () => {
  const from = (time: string) => `2026-12-23T${time}:00.000Z`;
  const github = (key: string, createdAt: string) => issueOf({ key, createdAt, tracker: "github" });
  const ops = (key: string, createdAt: string) => ({
    ...issueOf({ key, createdAt }),
    scope: "OPS",
  });
  const lines = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly reason: string; readonly count: number }>`
      SELECT reason, count FROM automation_events ORDER BY event_id
    `;
    return rows.map(({ reason, count }) => (count === 1 ? reason : `${reason} x${count}`));
  });
  const abouts = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly about: string }>`
      SELECT about_json AS "about" FROM automation_events ORDER BY event_id
    `;
    return rows.map(({ about }) => JSON.parse(about));
  });
  const lastAt = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly at: string }>`
      SELECT MAX(last_at) AS "at" FROM automation_events
    `;
    return row?.at;
  });
  const gone = (place: string) =>
    `${place} has not been found in project-1 for about an hour. What comes there starts nothing. If it is back, the automation starts again from then.`;
  const down = (place: string) =>
    `${place} does not answer for project-1: what it holds starts once it is back.`;
  const back = (place: string) => `${place} answers again for project-1: what it held starts now.`;

  it.effect.each([
    { key: "linear.app vel", place: "The team VEL", name: "linear", scope: "VEL" },
    {
      key: "github.com acme/web",
      place: "The repository acme/web",
      name: "acme/web",
      scope: "acme/web",
    },
  ])("$place gone is said once, at the sixty-first read without it", ({ key, place, ...about }) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      const issue = (number: string, createdAt: string) =>
        key.startsWith("github") ? github(number, createdAt) : issueOf({ key: number, createdAt });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at(from("09:00"));
        yield* automationWith(opened("project-1"));
        yield* sweepFor(from("09:00"), 1);
        tracker.unlinked.add(key);
        tracker.issues.push(issue("1", from("09:05")));
        // One read a minute, the first of them at six past.
        yield* sweepFor(from("09:06"), 59);
        assert.deepStrictEqual(yield* lines, []);
        yield* sweepFor(from("10:06"), 0);
        assert.deepStrictEqual(yield* lines, [gone(place)]);
        assert.deepStrictEqual(yield* abouts, [
          { code: "sourceGone", project: "project-1", ...about },
        ]);
      }).pipe(Effect.provide(layer));
      // A server that restarts, then the source back: nothing more is said.
      yield* Effect.gen(function* () {
        yield* sweepFor(from("10:10"), 70);
        tracker.unlinked.clear();
        yield* sweepFor(from("11:30"), 1);
        tracker.issues.push(issue("2", from("11:32")));
        yield* sweepFor(from("11:33"), 1);
        assert.deepStrictEqual(startedOn(started), [2]);
        assert.deepStrictEqual(yield* lines, [gone(place)]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("a source found again counts its reads anew, and starts what it held", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at(from("09:00"));
        yield* automationWith(opened("project-1"));
        yield* sweepFor(from("09:00"), 1);
        tracker.issues.push(issueOf({ key: "1", createdAt: from("09:05") }));
        tracker.unlinked.add("linear.app vel");
        yield* sweepFor(from("09:06"), 59);
        tracker.unlinked.clear();
        yield* sweepFor(from("10:06"), 0);
        assert.deepStrictEqual(startedOn(started), [1]);
        tracker.unlinked.add("linear.app vel");
        tracker.issues.push(issueOf({ key: "2", createdAt: from("10:06") }));
        yield* sweepFor(from("10:07"), 59);
        tracker.unlinked.clear();
        yield* sweepFor(from("11:07"), 0);
        assert.deepStrictEqual(startedOn(started), [1, 2]);
        assert.deepStrictEqual(yield* lines, []);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("tells the outage of a team while another of its service is down for good", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      const vel = [down("The team OPS"), down("The team VEL")];
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at(from("09:00"));
        tracker.issues.push(ops("9", from("08:00")));
        yield* automationWith(opened("project-1"));
        yield* sweepFor(from("09:00"), 1);
        tracker.muted.add("linear.app ops");
        yield* sweepFor(from("09:05"), 5);
        tracker.muted.add("linear.app vel");
        tracker.issues.push(issueOf({ key: "1", createdAt: from("10:00") }));
        yield* sweepFor(from("10:01"), 5);
        assert.deepStrictEqual(yield* lines, vel);
      }).pipe(Effect.provide(layer));
      yield* Effect.gen(function* () {
        yield* sweepFor(from("10:10"), 5);
        assert.deepStrictEqual(yield* lines, vel, "a restart says nothing again");
        tracker.muted.delete("linear.app vel");
        yield* sweepFor(from("10:20"), 5);
        assert.deepStrictEqual(startedOn(started), [1]);
        assert.deepStrictEqual(yield* lines, [...vel, back("The team VEL")]);
        assert.deepInclude((yield* abouts).at(-1), { name: "linear", scope: "VEL" });
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("tells a service whose teams all go and come back at once by its name", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at(from("09:00"));
        tracker.issues.push(ops("9", from("08:00")));
        yield* automationWith(opened("project-1"));
        yield* sweepFor(from("09:00"), 1);
        tracker.muted.add("linear");
        yield* sweepFor(from("09:05"), 5);
        tracker.muted.clear();
        yield* sweepFor(from("09:15"), 5);
        assert.deepStrictEqual(yield* lines, [down("linear"), back("linear")]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { how: "disconnected", code: "partlyConnected", says: "not connected" },
    { how: "notFound", code: "partlyFound", says: "not found" },
  ] as const)("a service $says is said once each time it is turned on", ({ how, code, says }) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      const line = `github ${says} for project-1: only issues from linear start this automation.`;
      const id = yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at(from("09:00"));
        tracker[how].add("github");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor(from("09:00"), 5);
        return id;
      }).pipe(Effect.provide(layer));
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        tracker.issues.push(
          github("1", from("09:10")),
          issueOf({ key: "2", createdAt: from("09:10") }),
        );
        yield* sweepFor(from("09:20"), 5);
        assert.deepStrictEqual(startedOn(started), [2]);
        assert.deepStrictEqual(yield* lines, [line]);
        assert.deepStrictEqual(yield* abouts, [
          {
            code,
            project: "project-1",
            field: "issues",
            sources: [{ name: "github" }],
            others: [{ name: "linear" }],
          },
        ]);
        // On again at once with nothing connected, it says so of this time too.
        yield* runs.setEnabled({ id, enabled: false });
        yield* at(from("09:30"));
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor(from("09:31"), 5);
        assert.deepStrictEqual(yield* lines, [`${line} x2`]);
        // Connected since: nothing to say of it, and what comes there starts from then.
        yield* runs.setEnabled({ id, enabled: false });
        tracker[how].clear();
        yield* at(from("09:40"));
        yield* runs.setEnabled({ id, enabled: true });
        tracker.issues.push(github("3", from("09:41")));
        yield* sweepFor(from("09:42"), 1);
        assert.deepStrictEqual(startedOn(started), [2, 3]);
        assert.deepStrictEqual(yield* lines, [`${line} x2`]);
        // Gone again days later, while it was off.
        yield* runs.setEnabled({ id, enabled: false });
        tracker[how].add("github");
        yield* at("2026-12-26T09:00:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-26T09:01:00.000Z", 5);
        assert.deepStrictEqual(yield* lines, [`${line} x3`]);
        assert.strictEqual(yield* lastAt, "2026-12-26T09:00:00.000Z");
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("nothing that can be read is said once, until it can and then no longer", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      const none =
        "Nothing can start this automation: linear and github cannot be read for project-1.";
      const again = "project-1 can be read again.";
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        yield* at(from("09:00"));
        tracker.disconnected.add("linear").add("github");
        const id = yield* automationWith(opened("project-1"));
        yield* automations.setEnabled({ id, enabled: false });
        yield* runs.setEnabled({ id, enabled: true });
        assert.deepStrictEqual(yield* lines, [none]);
        yield* sweepFor(from("09:01"), 30);
      }).pipe(Effect.provide(layer));
      yield* Effect.gen(function* () {
        yield* sweepFor(from("09:40"), 30);
        assert.deepStrictEqual(yield* lines, [none]);
        tracker.disconnected.clear();
        tracker.issues.push(issueOf({ key: "1", createdAt: from("10:12") }));
        yield* sweepFor(from("10:15"), 10);
        assert.deepStrictEqual(startedOn(started), [1]);
        assert.deepStrictEqual(yield* lines, [none, again]);
        tracker.disconnected.add("linear").add("github");
        yield* sweepFor(from("10:40"), 30);
        assert.deepStrictEqual(yield* lines, [`${none} x2`, again]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("nothing that can be read is said again of a later time it is turned on", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      const none =
        "Nothing can start this automation: linear and github cannot be read for project-1.";
      const id = yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at(from("09:00"));
        tracker.disconnected.add("linear").add("github");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor(from("09:00"), 30);
        assert.deepStrictEqual(yield* lines, [none]);
        // Off, its outage is over without a word: connected meanwhile, it starts.
        yield* runs.setEnabled({ id, enabled: false });
        tracker.disconnected.clear();
        yield* at(from("10:00"));
        yield* runs.setEnabled({ id, enabled: true });
        tracker.issues.push(issueOf({ key: "1", createdAt: from("10:01") }));
        yield* sweepFor(from("10:02"), 1);
        assert.deepStrictEqual(startedOn(started), [1]);
        tracker.disconnected.add("linear").add("github");
        yield* sweepFor("2026-12-26T09:00:00.000Z", 30);
        assert.deepStrictEqual(yield* lines, [`${none} x2`]);
        assert.strictEqual(yield* lastAt, "2026-12-26T09:00:00.000Z");
        return id;
      }).pipe(Effect.provide(layer));
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* sweepFor("2026-12-26T10:00:00.000Z", 30);
        assert.deepStrictEqual(yield* lines, [`${none} x2`], "a restart says nothing again");
        yield* runs.setEnabled({ id, enabled: false });
        yield* at("2026-12-26T11:00:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-26T11:01:00.000Z", 30);
        assert.deepStrictEqual(yield* lines, [`${none} x3`]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("an outage, its end and another one are each said, while it stays on", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      const none =
        "Nothing can start this automation: linear and github cannot be read for project-1.";
      const again = "project-1 can be read again.";
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at(from("09:00"));
        yield* automationWith(opened("project-1"));
        yield* sweepFor(from("09:00"), 1);
        for (const [index, [down, up]] of [
          ["09:10", "10:10"],
          ["11:00", "12:00"],
        ].entries()) {
          const times = index === 0 ? "" : " x2";
          tracker.disconnected.add("linear").add("github");
          yield* sweepFor(from(down!), 20);
          assert.strictEqual((yield* lines)[0], `${none}${times}`);
          assert.strictEqual((yield* lines).length, index === 0 ? 1 : 2);
          tracker.disconnected.clear();
          yield* sweepFor(from(up!), 20);
          assert.deepStrictEqual(yield* lines, [`${none}${times}`, `${again}${times}`]);
        }
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("Linear not connected, beside a repository with no issues, is all there is", () =>
    Effect.gen(function* () {
      const linear = { tracker: IssueTrackerKind.make("linear"), host: "linear.app" };
      const projectId = ProjectId.make("project-1");
      const held: Array<ReturnType<typeof issueOf>> = [];
      let isConnected = false;
      const forge = forgeLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(IssueService.IssueService)({
              list: () =>
                Effect.sync(
                  () =>
                    ({
                      viewers: {},
                      trackers: [linear, { tracker: "bitbucket", host: "bitbucket.org" }].map(
                        (each) => ({
                          ...each,
                          projectCount: 1,
                          capabilities: null,
                          configured: false,
                          detail: null,
                        }),
                      ),
                      entries: isConnected ? held : [],
                      errors: isConnected
                        ? []
                        : [
                            {
                              ...linear,
                              projectId,
                              projectTitle: "Atelier",
                              message: "Linear is not connected.",
                              reason: "unauthenticated",
                              scope: "VEL",
                            },
                          ],
                      nextCursors: {},
                      // Linear gives its time with each answer.
                      scopes: [
                        {
                          ...linear,
                          projectId,
                          scope: "VEL",
                          ...(isConnected ? { clockAhead: 0 } : {}),
                        },
                      ],
                    }) as never,
                ),
            }),
            Layer.mock(PullRequestService.PullRequestService)({}),
            Layer.mock(ProjectService.ProjectService)({
              getByWorkspaceRoot: () => Effect.succeedSome({ id: projectId } as never),
            }),
          ),
        ),
      );
      const { started, layer } = yield* setup({ forge });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at(from("09:00"));
        yield* automationWith(opened("project-1"));
        yield* sweepFor(from("09:00"), 30);
        assert.deepStrictEqual(yield* lines, [
          "Nothing can start this automation: linear cannot be read for project-1.",
        ]);
        const [listed] = yield* inbox.list.pipe(Stream.take(1), Stream.runCollect);
        const [item] = listed!.items;
        assert.deepStrictEqual(item?.kind === "failure" ? [item.trouble, item.service] : [], [
          "disconnected",
          "linear",
        ]);
        // Connected the next day: what came since it was turned on starts, as with Linear alone.
        held.push(
          issueOf({ key: "1", createdAt: from("08:59") }),
          issueOf({ key: "2", createdAt: from("09:01") }),
          issueOf({ key: "3", createdAt: from("20:00") }),
        );
        isConnected = true;
        yield* sweepFor("2026-12-24T09:00:00.000Z", 60);
        assert.deepStrictEqual(startedOn(started), [2, 3]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("a service with no account is not told as one that was not found", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at(from("09:00"));
        tracker.issues.push(ops("9", from("08:00")));
        tracker.disconnected.add("github");
        tracker.notFound.add("linear.app ops");
        yield* automationWith(opened("project-1"));
        yield* sweepFor(from("09:00"), 5);
        assert.deepStrictEqual(yield* lines, [
          "github not connected for project-1: only issues from linear (VEL) start this automation.",
          "linear (OPS) not found for project-1: only issues from linear (VEL) start this automation.",
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("a read stopped for want of room leaves its mark at what it looked at last", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup({ recordRuns: "open" });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        const mark = Effect.map(
          sql<{ readonly at: string }>`
            SELECT marker_at AS "at" FROM automation_watch_sources WHERE source = 'linear.app vel'
          `,
          ([row]) => row?.at,
        );
        yield* at(from("09:00"));
        const id = yield* automationWith(opened("project-1"), "queue");
        yield* sweepFor(from("09:00"), 1);
        // One place is left behind the run going on.
        yield* running(id, AutomationRuns.QUEUED_AT_MOST);
        tracker.issues.push(
          issueOf({ key: "1", createdAt: from("09:02") }),
          issueOf({ key: "2", createdAt: from("09:03") }),
          issueOf({ key: "3", createdAt: from("09:04") }),
        );
        yield* sweepFor(from("09:05"), 0);
        assert.deepStrictEqual(startedOn(started), [1]);
        assert.strictEqual(yield* mark, from("09:02"));
        yield* endRuns;
        yield* sweepFor(from("09:10"), 3);
        assert.deepStrictEqual(startedOn(started), [1, 2, 3]);
        assert.strictEqual(yield* mark, from("09:04"));
      }).pipe(Effect.provide(layer));
    }),
  );
});

describe("a source one read did not find, there again at once", () => {
  it.effect.each(["the computer sleeps", "the server is stopped", "no service answers"])(
    "keeps its place while %s for hours",
    (meanwhile) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        tracker.repositories.push("acme/api");
        const api = (number: number, createdAt: string) =>
          tracker.pullRequests.push(pullRequestOf({ number, createdAt, repository: "acme/api" }));
        const before = Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T09:00:00.000Z");
          yield* automationWith({ type: "pullRequestOpened", project: "project-1" });
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          tracker.unlinked.add("github.com acme/api");
          yield* sweepFor("2026-12-23T09:04:00.000Z", 0);
          tracker.unlinked.clear();
          api(1, "2026-12-23T09:05:00.000Z");
        });
        const after = Effect.gen(function* () {
          if (meanwhile === "no service answers") {
            tracker.failing.reads = "No service answers.";
            yield* sweepFor("2026-12-23T09:06:00.000Z", 90);
            tracker.failing.reads = null;
          }
          api(2, "2026-12-23T11:00:00.000Z");
          yield* sweepFor("2026-12-23T11:10:00.000Z", 40);
        });
        const parts =
          meanwhile === "the server is stopped" ? [before, after] : [Effect.andThen(before, after)];
        // Each part has a server of its own.
        for (const part of parts) yield* part.pipe(Effect.provide(layer));
        assert.deepStrictEqual(
          started.map(({ key }) => /acme\/(.+)$/.exec(key)?.[1]),
          ["api/pull/1", "api/pull/2"],
        );
      }),
  );
});

describe("a source down while the engine is stopped", () => {
  it.effect.each([
    { first: "the source", stop: "stopped" },
    { first: "the source", stop: "unregistered" },
    { first: "the engine", stop: "stopped" },
    { first: "the engine", stop: "unregistered" },
  ] as const)("starts each item once, $first back first ($stop)", ({ first, stop }) =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      const pullRequest = (number: number, repository: string, createdAt: string) =>
        tracker.pullRequests.push(pullRequestOf({ number, repository, createdAt }));
      const names = () => started.map(({ key }) => /acme\/(.+)$/.exec(key)?.[1]);
      const back = {
        "the source": () => tracker.muted.clear(),
        "the engine": () => (failing[stop] = false),
      };
      tracker.repositories.push("acme/api");
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith({ type: "pullRequestOpened", project: "project-1" });
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.muted.add("acme/api");
        failing[stop] = true;
        pullRequest(1, "acme/web", "2026-12-23T09:02:00.000Z");
        pullRequest(2, "acme/api", "2026-12-23T09:03:00.000Z");
        yield* sweepFor("2026-12-23T09:04:00.000Z", 5);
        assert.deepStrictEqual(names(), []);
      }).pipe(Effect.provide(layer));
      // Built anew: a server that restarts, twice.
      yield* Effect.gen(function* () {
        back[first]();
        yield* sweepFor("2026-12-23T09:20:00.000Z", 5);
        assert.deepStrictEqual(names(), first === "the engine" ? ["web/pull/1"] : []);
      }).pipe(Effect.provide(layer));
      yield* Effect.gen(function* () {
        back["the source"]();
        back["the engine"]();
        yield* sweepFor("2026-12-23T09:40:00.000Z", 5);
        assert.deepStrictEqual(names(), ["web/pull/1", "api/pull/2"]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts once what it kept while paused, with what the source held", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        const { id, listed, issuesAt } = yield* pausedBot(tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        tracker.muted.add("github");
        failing.unregistered = true;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        tracker.issues.push(
          issueOf({ key: "50", createdAt: "2026-12-23T09:06:00.000Z", tracker: "github" }),
        );
        yield* sweepFor("2026-12-23T09:07:00.000Z", 90);
        assert.strictEqual((yield* listed)?.heldStarts, 3);
        tracker.muted.clear();
        yield* sweepFor("2026-12-23T10:40:00.000Z", 2);
        assert.deepStrictEqual(startedOn(started), []);
      }).pipe(Effect.provide(layer));
      yield* Effect.gen(function* () {
        failing.unregistered = false;
        yield* sweepFor("2026-12-23T10:45:00.000Z", 5);
        assert.deepStrictEqual(startedOn(started), [0, 1, 2, 50]);
      }).pipe(Effect.provide(layer));
    }),
  );
});

describe("a service that comes and goes", () => {
  it.effect.each(["one of two", "the only one"])(
    "keeps two lines in the history, and a pause meanwhile with what it says (%s)",
    (which) =>
      Effect.gen(function* () {
        const { tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const sql = yield* SqlClient.SqlClient;
          if (which === "one of two") tracker.repositories.push("acme/api");
          yield* at("2026-12-23T09:00:00.000Z");
          const id = yield* automationWith({ type: "pullRequestOpened", project: "project-1" });
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          const about = JSON.stringify({
            code: "tooManyStartsHere",
            count: 60,
            busiest: [{ name: "Tri", count: 41 }],
          });
          for (let time = 0; time < 120; time++) {
            if (time === 60) {
              yield* sql`
                INSERT INTO automation_events (
                  automation_id, kind, reason, about_json, first_at, last_at, count
                ) VALUES (${id}, 'cancelled', 'Paused', ${about}, '2026-12-23T13:00:00.000Z',
                  '2026-12-23T13:00:00.000Z', 1)
              `;
            }
            const isDown = time % 2 === 0;
            if (which === "the only one") tracker.failing.reads = isDown ? "It is down." : null;
            else if (isDown) tracker.muted.add("acme/api");
            else tracker.muted.delete("acme/api");
            const from = Date.parse("2026-12-23T09:02:00.000Z") + time * 4 * 60_000;
            yield* sweepFor(DateTime.formatIso(DateTime.makeUnsafe(from)), 3);
          }
          const rows = yield* sql<{
            readonly kind: string;
            readonly count: number;
            readonly about: string;
          }>`SELECT kind, count, about_json AS "about" FROM automation_events ORDER BY event_id`;
          const outage = which === "the only one" ? "failed" : "missed";
          assert.deepStrictEqual(
            rows.map(({ kind }) => kind),
            [outage, "recovered", "cancelled", outage, "recovered"],
          );
          assert.deepStrictEqual([rows[1]?.count, rows[4]?.count], [30, 30]);
          assert.strictEqual(rows[2]?.about, about);
        }).pipe(Effect.provide(layer));
      }),
  );
});

describe("the version before, opened again on the same database", () => {
  const from = (time: string) => `2026-12-23T${time}:00.000Z`;
  /** The one mark that version reads: it starts what is after it, all of it when it is empty. */
  const itsMark = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly at: string; readonly ids: string }>`
      SELECT marker_at AS "at", marker_ids_json AS "ids" FROM automation_watches
    `;
    return rows[0];
  });

  it.effect.each([opened("project-1"), changedTo("Triage")])(
    "starts nothing older than its last read here (%o)",
    (trigger) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const sql = yield* SqlClient.SqlClient;
          yield* at(from("09:00"));
          tracker.issues.push(issueOf({ key: "1", createdAt: from("08:30") }));
          yield* automationWith(trigger);
          yield* sweepFor(from("09:00"), 1);
          assert.deepStrictEqual(yield* itsMark, { at: from("09:00"), ids: "[]" });
          tracker.issues.push(issueOf({ key: "2", createdAt: from("09:10") }));
          yield* sweepFor(from("09:20"), 0);
          assert.deepStrictEqual(yield* itsMark, { at: from("09:19"), ids: "[]" });
          assert.deepStrictEqual(
            yield* sql<{ readonly complete: number }>`SELECT complete FROM automation_baselines`,
            [{ complete: 1 }],
          );
          // What a silent source holds is not read yet: the mark waits for it.
          tracker.muted.add("github");
          tracker.issues.push(issueOf({ key: "3", createdAt: from("09:30") }));
          yield* sweepFor(from("09:40"), 1);
          assert.deepStrictEqual(yield* itsMark, { at: from("09:19"), ids: "[]" });
          tracker.muted.clear();
          yield* sweepFor(from("09:50"), 0);
          assert.deepStrictEqual(yield* itsMark, { at: from("09:49"), ids: "[]" });
          assert.deepStrictEqual(startedOn(started), [2, 3]);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each([true, false])(
    "starts nothing that came during a pause a person made here (read when on again: %s)",
    (isRead) =>
      Effect.gen(function* () {
        const { tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* at(from("09:00"));
          const id = yield* automationWith(opened("project-1"));
          yield* sweepFor(from("09:00"), 1);
          yield* runs.setEnabled({ id, enabled: false });
          tracker.issues.push(issueOf({ key: "1", createdAt: from("09:10") }));
          yield* at(from("10:00"));
          if (!isRead) tracker.failing.reads = "It is down.";
          yield* runs.setEnabled({ id, enabled: true });
          assert.deepStrictEqual(yield* itsMark, { at: from("10:00"), ids: "[]" });
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect.each([true, false])(
    "paused by a person there, starts nothing from then once back here (on again there: %s)",
    (isOnThere) =>
      Effect.gen(function* () {
        const { started, tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const sql = yield* SqlClient.SqlClient;
          yield* at(from("09:00"));
          const id = yield* automationWith(opened("project-1"));
          yield* sweepFor(from("09:00"), 1);
          tracker.issues.push(issueOf({ key: "1", createdAt: from("10:00") }));
          yield* sql`DELETE FROM automation_watches`;
          if (isOnThere) {
            yield* sql`
              INSERT INTO automation_watches (automation_id, marker_at, marker_ids_json)
              VALUES (${id}, ${from("11:00")}, '[]')
            `;
          }
          yield* sweepFor(from("11:10"), 1);
          tracker.issues.push(issueOf({ key: "2", createdAt: from("11:30") }));
          yield* sweepFor(from("12:00"), 1);
          assert.deepStrictEqual(startedOn(started), [2]);
        }).pipe(Effect.provide(layer));
      }),
  );
});

describe("a change an automation made while another waits", () => {
  const old = "2026-12-20T08:00:00.000Z";
  const hours = (count: number) =>
    DateTime.formatIso(
      DateTime.makeUnsafe(Date.parse("2026-12-23T10:00:00.000Z") + count * 3_600_000),
    );
  /** The change to "Triage" an automation makes on the issue at `index`, noted as a step does. */
  const automationMoves = (tracker: ReturnType<typeof fakeTracker>, index: number, when: string) =>
    Effect.gen(function* () {
      const inbox = yield* AutomationInbox.AutomationInbox;
      const issue = tracker.issues[index]!;
      const value = AutomationInbox.changeValue("state", "Triage", true, issue.tracker);
      yield* at(when);
      yield* inbox.noteChange(issue.url, "state", value);
      tracker.issues[index] = { ...issue, ...moved(issue.key.slice(4), old, when) };
      yield* inbox.settleChange(issue.url, "state", [value], true);
    });

  /** Paused with all it can keep: 200 starts, and issue 900 in Backlog. */
  const fullOne = (tracker: ReturnType<typeof fakeTracker>) =>
    Effect.gen(function* () {
      tracker.issues.push(moved("900", old, old, "Backlog"));
      const paused = yield* pausedBot(tracker, changedTo("Triage"));
      paused.issuesAt("2026-12-23T09:01:00.000Z", 0, 200);
      yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
      assert.strictEqual((yield* paused.listed)?.heldStarts, 200);
      return paused;
    });
  /** Turned on again until all it kept has started, and it reads on. */
  const goOn = (id: AutomationId, from: string) =>
    Effect.gen(function* () {
      const runs = yield* AutomationRuns.AutomationRuns;
      const sql = yield* SqlClient.SqlClient;
      for (let minute = 0; minute < 12; minute++) {
        yield* TestClock.setTime(Date.parse(from) + minute * 60_000);
        yield* sql`UPDATE workflow_runs SET started_at = '2026-12-01T00:00:00.000Z'`;
        yield* runs.setEnabled({ id, enabled: true });
        yield* runs.sweep;
      }
    });

  it.effect.each([2, 26, 24 * 20])(
    "starts nothing on it once there is room, %i hours later",
    (after) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { id } = yield* fullOne(harness.tracker);
          yield* automationMoves(harness.tracker, 0, "2026-12-23T09:10:00.000Z");
          // Another reads all along: what it saw says nothing for the one that waits.
          yield* automationWith(changedTo("Backlog"));
          yield* sweepFor("2026-12-23T09:12:00.000Z", 2);
          yield* sweepFor(hours(after), 1);
          yield* goOn(id, hours(after + 1));
          assert.lengthOf(harness.started, 200);
          assert.notInclude(startedOn(harness.started), 900);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("starts nothing on it a day after a read that stopped before it, out of room", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        harness.tracker.issues.push(moved("900", old, old, "Backlog"));
        const paused = yield* pausedBot(harness.tracker, changedTo("Triage"));
        paused.issuesAt("2026-12-23T09:01:00.000Z", 0, 201);
        yield* automationMoves(harness.tracker, 0, "2026-12-23T09:01:30.000Z");
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* sweepFor(hours(26), 1);
        yield* goOn(paused.id, hours(27));
        assert.deepStrictEqual(startedOn(harness.started).toSorted(byNumber), numbers(0, 201));
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts on it once a person moved it out and in again meanwhile", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { issues } = harness.tracker;
        const { id } = yield* fullOne(harness.tracker);
        yield* automationMoves(harness.tracker, 0, "2026-12-23T09:10:00.000Z");
        yield* sweepFor("2026-12-23T09:12:00.000Z", 1);
        issues[0] = moved("900", old, hours(30), "Backlog");
        yield* sweepFor(hours(30.1), 1);
        issues[0] = moved("900", old, hours(31));
        yield* sweepFor(hours(31.1), 1);
        yield* goOn(id, hours(40));
        assert.include(startedOn(harness.started), 900);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect(
    "starts on an issue already there that a person moved out and in while it was full",
    () =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { issues } = harness.tracker;
          issues.push(moved("900", old, old));
          const { id, issuesAt } = yield* pausedBot(harness.tracker, changedTo("Triage"));
          issuesAt("2026-12-23T09:01:00.000Z", 0, 200);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          issues[0] = moved("900", old, "2026-12-23T09:10:00.000Z", "Backlog");
          yield* sweepFor("2026-12-23T09:11:00.000Z", 1);
          issues[0] = moved("900", old, "2026-12-23T09:20:00.000Z");
          yield* sweepFor("2026-12-23T09:21:00.000Z", 1);
          yield* goOn(id, hours(2));
          assert.include(startedOn(harness.started), 900);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("starts nothing on it when its service comes back a day later", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(
          { ...moved("900", old, old, "Backlog"), ...github },
          { ...moved("901", old, old, "Backlog"), ...github },
        );
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.muted.add("github");
        yield* automationMoves(tracker, 0, "2026-12-23T09:10:00.000Z");
        tracker.issues[0] = { ...tracker.issues[0]!, ...github };
        tracker.issues[1] = { ...moved("901", old, "2026-12-23T09:12:00.000Z"), ...github };
        yield* sweepFor("2026-12-23T09:13:00.000Z", 1);
        yield* sweepFor(hours(30), 1);
        tracker.muted.delete("github");
        yield* sweepFor(hours(31), 1);
        assert.deepStrictEqual(startedOn(started), [901]);
      }).pipe(Effect.provide(layer));
    }),
  );
  const github = {
    tracker: issueOf({ key: "0", createdAt: old, tracker: "github" }).tracker,
    host: "github.com",
    scope: "acme/web",
  };

  it.effect("starts nothing on it a day after the one read that did not find its team", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(moved("900", old, old, "Backlog"), moved("901", old, old, "Backlog"));
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        yield* automationMoves(tracker, 0, "2026-12-23T09:02:00.000Z");
        tracker.issues[1] = moved("901", old, "2026-12-23T09:02:00.000Z");
        // GitHub, there too, is read past it.
        tracker.unlinked.add("linear.app vel");
        yield* sweepFor("2026-12-23T09:03:00.000Z", 0);
        tracker.unlinked.clear();
        yield* sweepFor(hours(26), 1);
        assert.deepStrictEqual(startedOn(started), [901]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts nothing on it when the project was read while it was being written", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(moved("900", old, old, "Backlog"));
        yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        const { url } = tracker.issues[0]!;
        // Edited by a person at that moment, so the read looks at it, still in Backlog.
        tracker.issues[0] = moved("900", old, "2026-12-23T09:01:50.000Z", "Backlog");
        yield* at("2026-12-23T09:01:55.000Z");
        yield* inbox.noteChange(url, "state", "Triage");
        yield* sweepFor("2026-12-23T09:02:00.000Z", 0);
        yield* at("2026-12-23T09:02:05.000Z");
        tracker.issues[0] = moved("900", old, "2026-12-23T09:02:04.000Z");
        yield* inbox.settleChange(url, "state", ["Triage"], true);
        yield* sweepFor("2026-12-23T09:03:00.000Z", 1);
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(layer));
    }),
  );
});

describe("a watch from before each source had its own mark", () => {
  const github = (key: string, createdAt: string) => issueOf({ key, createdAt, tracker: "github" });
  const from = (time: string) => `2026-12-23T${time}:00.000Z`;
  /** On the version before, turned on at nine, with the one mark its sources shared. */
  const before = (
    trigger: AutomationGraph["trigger"],
    marker: { readonly at: string; readonly ids: ReadonlyArray<string> },
  ) =>
    Effect.gen(function* () {
      yield* runMigrations({ toMigrationInclusive: 156 });
      const sql = yield* SqlClient.SqlClient;
      yield* at(from("09:00"));
      const id = yield* automationWith(trigger);
      yield* sql`
        INSERT INTO automation_watches (automation_id, marker_at, marker_ids_json)
        VALUES (${id}, ${marker.at}, ${JSON.stringify(marker.ids)})
      `;
      return id;
    });

  it.effect("reads on from it in each source, starting all that came since, and once", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        const looked = github("5", from("09:20"));
        yield* before(opened("project-1"), {
          at: from("09:00"),
          // GitHub was down since: what was looked at past the mark is in it, with its date.
          ids: [
            "https://linear.app/atelier/issue/VEL-1",
            `https://linear.app/atelier/issue/VEL-3@${from("09:10")}`,
          ],
        });
        tracker.issues.push(
          issueOf({ key: "0", createdAt: from("08:50") }),
          issueOf({ key: "1", createdAt: from("09:00") }),
          issueOf({ key: "2", createdAt: from("09:00") }),
          issueOf({ key: "3", createdAt: from("09:10") }),
          github("4", from("08:30")),
          looked,
        );
        tracker.muted.add("github");
        yield* runMigrations();
        yield* sweepFor(from("09:30"), 1);
        assert.deepStrictEqual(startedOn(started), [2]);
        tracker.muted.delete("github");
        yield* sweepFor(from("09:40"), 2);
        assert.deepStrictEqual(startedOn(started), [2, 5]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("of one that waits for changes, keeps which issues already matched", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const id = yield* before(changedTo("Triage"), { at: from("09:00"), ids: [] });
        const old = "2026-12-20T00:00:00.000Z";
        tracker.issues.push(moved("0", old, old), moved("1", old, old, "Backlog"));
        yield* sql`
          INSERT INTO automation_baselines (automation_id, complete, at)
          VALUES (${id}, 1, ${from("09:00")})
        `;
        yield* sql`
          INSERT INTO automation_matching (automation_id, url)
          VALUES (${id}, 'https://linear.app/atelier/issue/VEL-0')
        `;
        yield* runMigrations();
        tracker.issues[0] = moved("0", old, from("09:10"));
        tracker.issues[1] = moved("1", old, from("09:11"));
        yield* sweepFor(from("09:20"), 2);
        assert.deepStrictEqual(startedOn(started), [1]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("of one paused by itself, keeps what came since, then starts it all", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const id = yield* before(opened("project-1"), { at: from("09:00"), ids: [] });
        yield* sql`UPDATE automations SET enabled = 0, paused_by = 'starts'`;
        yield* sql`
          INSERT INTO automation_held_starts (
            automation_id, start_key, trigger_json, watched, held_at
          ) VALUES (
            ${id}, ${`opened:${id}:https://linear.app/atelier/issue/VEL-1`},
            ${JSON.stringify(issueOf({ key: "1", createdAt: from("09:01") }))},
            'issueOpened:project-1', ${from("09:01")}
          )
        `;
        yield* runMigrations();
        tracker.issues.push(issueOf({ key: "2", createdAt: from("09:05") }));
        yield* sweepFor(from("09:10"), 1);
        const [listed] = (yield* automations.list).automations;
        assert.deepStrictEqual([listed?.enabled, listed?.heldStarts], [false, 2]);
        yield* at(from("09:20"));
        yield* runs.setEnabled({ id, enabled: true });
        assert.deepStrictEqual(startedOn(started), [1, 2]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("of one a person paused, starts nothing that came before it is on again", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const id = yield* before(opened("project-1"), { at: from("09:00"), ids: [] });
        yield* runs.setEnabled({ id, enabled: false }).pipe(Effect.ignore);
        yield* sql`DELETE FROM automation_watches`;
        yield* runMigrations();
        tracker.issues.push(issueOf({ key: "1", createdAt: from("09:05") }));
        yield* sweepFor(from("09:10"), 1);
        yield* at(from("09:20"));
        yield* runs.setEnabled({ id, enabled: true });
        tracker.issues.push(issueOf({ key: "2", createdAt: from("09:21") }));
        yield* sweepFor(from("09:22"), 1);
        assert.deepStrictEqual(startedOn(started), [2]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts from it in a repository added since, and not in one it no longer has", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* before(
          { type: "pullRequestOpened", project: "project-1" },
          {
            at: from("09:00"),
            ids: [],
          },
        );
        yield* runMigrations();
        const pullRequest = (number: number, repository: string, time: string) =>
          pullRequestOf({ number, repository, createdAt: from(time) });
        tracker.pullRequests.push(
          pullRequest(1, "acme/api", "08:00"),
          pullRequest(2, "acme/api", "09:05"),
          pullRequest(3, "acme/web", "09:06"),
        );
        tracker.unlinked.add("github.com acme/web");
        yield* sweepFor(from("09:10"), 1);
        tracker.unlinked.clear();
        yield* sweepFor(from("09:20"), 1);
        tracker.pullRequests.push(pullRequest(4, "acme/web", "09:25"));
        yield* sweepFor(from("09:30"), 1);
        assert.deepStrictEqual(
          started.map(({ key }) => /acme\/(.+)$/.exec(key)?.[1]),
          ["api/pull/2", "web/pull/4"],
        );
      }).pipe(Effect.provide(layer));
    }),
  );
});

describe("the list of automations", () => {
  it.effect("says what cannot start and how to mend it, and that all is stopped", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const cure = Effect.map(runs.list, ({ automations: [first] }) => first?.cannotStart);
        const tag = `${Automations.workflowName(id)}@1`;
        assert.isUndefined(yield* cure);
        assert.notProperty(yield* runs.list, "stopped");
        harness.health.aside.set(tag, "broken");
        assert.strictEqual(yield* cure, "change");
        harness.health.aside.set(tag, "unreadable");
        assert.strictEqual(yield* cure, "publish");
        yield* sql`UPDATE automations SET draft_json = '{}'`;
        assert.strictEqual(yield* cure, "unreadable");
        // Its steps cannot be changed either: the editor does not open.
        harness.health.aside.set(tag, "broken");
        assert.strictEqual(yield* cure, "unreadable");
        // An older version set aside, with no run left on it, keeps the newest from nothing.
        harness.health.aside.clear();
        harness.health.aside.set(`${Automations.workflowName(id)}@0`, "broken");
        assert.isUndefined(yield* cure);

        harness.health.stopped = true;
        assert.isTrue((yield* runs.list).stopped);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("asks to change a draft that publishing would refuse, not to publish it", () =>
    Effect.gen(function* () {
      const harness = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const id = yield* automationWith(opened("project-1"));
        yield* unreadable(id, "{}");
        harness.health.aside.set(`${Automations.workflowName(id)}@1`, "unreadable");
        const cure = Effect.map(runs.list, ({ automations: [first] }) => first?.cannotStart);
        assert.strictEqual(yield* cure, "publish");
        const { draft } = yield* automations.find({ id });
        yield* automations.updateDraft({
          id,
          graph: {
            ...draft.graph,
            steps: [{ id: "tell", title: "", type: "notify", message: [] }],
          },
          revision: draft.revision,
        });
        assert.strictEqual(yield* cure, "change");
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("an older version that cannot run", () => {
  it.effect.each([
    ["queue", { holds: "queue" }],
    ["skip", { holds: "skip" }],
    ["parallel", {}],
  ] as const)("has its runs said, and what they do to new ones: %s", ([whileRunning, holds]) =>
    Effect.gen(function* () {
      const harness = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const id = yield* automationWith(opened("project-1"), whileRunning);
        // Listed after it.
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(opened("project-2"), whileRunning);
        yield* running(id, 2);
        yield* republish(id, opened("project-2"));
        const stuck = Effect.map(runs.list, ({ automations }) =>
          automations.map((each) => each.stuckRuns),
        );
        assert.deepStrictEqual(yield* stuck, [undefined, undefined]);
        harness.health.aside.set(`${Automations.workflowName(id)}@1`, "broken");
        assert.deepStrictEqual(yield* stuck, [
          { runIds: ["held-0", "held-1"], ...holds },
          undefined,
        ]);
        // The newest starts all the same: nothing of it is to be changed.
        assert.isUndefined((yield* runs.list).automations[0]?.cannotStart);
        // A run that stopped on an error gave its place back: only one that skips minds it.
        yield* sql`UPDATE workflow_runs SET status = 'paused'`;
        assert.deepStrictEqual(yield* stuck, [
          {
            runIds: ["held-0", "held-1"],
            ...(whileRunning === "skip" ? { holds: "skip" } : {}),
          },
          undefined,
        ]);
        yield* sql`UPDATE workflow_runs SET ended_at = started_at WHERE run_id = 'held-0'`;
        assert.deepStrictEqual((yield* stuck)[0]?.runIds, ["held-1"]);
        yield* sql`UPDATE workflow_runs SET ended_at = started_at`;
        assert.deepStrictEqual(yield* stuck, [undefined, undefined]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("the times of a version that cannot run", () => {
  const hourly = { type: "interval", everyMinutes: 60 } as const;
  const missed = Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly code: string; readonly kind: string; readonly count: number }>`
      SELECT json_extract(about_json, '$.code') AS "code", kind, count
      FROM automation_events ORDER BY event_id
    `,
  );
  const publishAgain = Effect.fnUntraced(function* (id: AutomationId) {
    const runs = yield* AutomationRuns.AutomationRuns;
    const { draft, publishedVersion } = yield* (yield* Automations.Automations).find({ id });
    yield* runs.publish({ id, baseVersion: publishedVersion, revision: draft.revision }, true);
  });

  it.effect.each([
    ["it breaks", "broken", "publish", daily, "2026-12-24T08:00:00.000Z", 1],
    ["it cannot be read", "unreadable", "publish", daily, "2026-12-24T08:00:00.000Z", 1],
    ["a new server runs it", "broken", "server", daily, "2026-12-24T08:00:00.000Z", 1],
    ["it runs at an interval", "broken", "publish", hourly, "2026-12-23T18:00:00.000Z", 10],
    ["an interval not read", "unreadable", "publish", hourly, "2026-12-23T18:00:00.000Z", 10],
  ] as const)(
    "are not made up for once it is mended, and the history says so: %s",
    ([, how, by, trigger, next, count]) =>
      Effect.gen(function* () {
        const harness = yield* setup();
        const id = yield* Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T07:00:00.000Z");
          const id = yield* automationWith(trigger);
          yield* sweepFor("2026-12-23T07:00:00.000Z", 0);
          harness.failing.unregistered = true;
          harness.health.aside.set(`${Automations.workflowName(id)}@1`, how);
          if (how === "unreadable") yield* unreadable(id, "{}");
          return id;
        }).pipe(Effect.provide(harness.layer));
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          for (let hour = 8; hour <= 17; hour++) {
            yield* sweepFor(`2026-12-23T${String(hour).padStart(2, "0")}:00:00.000Z`, 1);
          }
          assert.lengthOf(harness.started, 0);
          harness.failing.unregistered = false;
          if (by === "publish") yield* publishAgain(id);
          harness.health.aside.clear();
          yield* sweepFor("2026-12-23T17:02:00.000Z", 5);
          assert.lengthOf(harness.started, 0);
          assert.deepStrictEqual(yield* missed, [{ code: "couldNotRun", kind: "missed", count }]);
          assert.strictEqual((yield* runs.list).automations[0]?.nextRunAt, next);
          yield* sweepFor(next, 1);
          assert.deepStrictEqual(
            harness.started.map((run) => run.trigger),
            [{ trigger: { scheduledAt: next } }],
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.each(["broken", "unreadable"] as const)(
    "are passed over by publishing, before any look at them: %s",
    (how) =>
      Effect.gen(function* () {
        const harness = yield* setup();
        const id = yield* Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T07:00:00.000Z");
          const id = yield* automationWith(daily);
          yield* sweepFor("2026-12-23T07:00:00.000Z", 0);
          if (how === "unreadable") yield* unreadable(id, "{}");
          return id;
        }).pipe(Effect.provide(harness.layer));
        yield* Effect.gen(function* () {
          harness.health.aside.set(`${Automations.workflowName(id)}@1`, how);
          yield* at("2026-12-23T17:00:00.000Z");
          yield* publishAgain(id);
          harness.health.aside.clear();
          yield* sweepFor("2026-12-23T17:00:30.000Z", 1);
          assert.lengthOf(harness.started, 0);
          assert.deepStrictEqual(yield* missed, [
            { code: "couldNotRun", kind: "missed", count: 1 },
          ]);
          // A server that was off is another matter: it makes up for the last time, as before.
          yield* sweepFor("2026-12-24T17:00:00.000Z", 1);
          assert.deepStrictEqual(
            harness.started.map((run) => run.trigger),
            [{ trigger: { scheduledAt: "2026-12-24T08:00:00.000Z", late: true } }],
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("keep none of the others from theirs, whatever fails as they are left behind", () =>
    Effect.gen(function* () {
      const harness = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T07:00:00.000Z");
        yield* automationWith(daily);
        yield* sweepFor("2026-12-23T07:00:00.000Z", 0);
        harness.health.aside = Object.assign(new Map([["another@1", "broken" as const]]), {
          has: () => {
            throw new Error("Not to be read.");
          },
        });
        yield* sweepFor("2026-12-23T08:00:00.000Z", 1);
        assert.lengthOf(harness.started, 1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("wait for the end of an outage, which is said once", () => {
    const logged: Array<string> = [];
    const logs = Logger.layer([
      Logger.make(({ logLevel, message }) => {
        if (logLevel !== "Debug" && logLevel !== "Trace") logged.push(String([message].flat()[0]));
      }),
    ]);
    return Effect.gen(function* () {
      const harness = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T07:00:00.000Z");
        const id = yield* automationWith(daily);
        yield* sweepFor("2026-12-23T07:00:00.000Z", 0);
        harness.health.aside.set(`${Automations.workflowName(id)}@1`, "broken");
        logged.length = 0;
        yield* sql.unsafe("PRAGMA query_only = ON");
        yield* sweepFor("2026-12-23T08:00:00.000Z", 10);
        const [first, ...more] = logged;
        assert.match(first ?? "", /^The database takes no writes/);
        assert.deepStrictEqual(more, []);
        yield* sql.unsafe("PRAGMA query_only = OFF");
        yield* sweepFor("2026-12-23T08:10:00.000Z", 1);
        assert.deepStrictEqual(yield* missed, [{ code: "couldNotRun", kind: "missed", count: 1 }]);
        assert.lengthOf(harness.started, 0);
      }).pipe(
        Effect.provide(
          harness.layer.pipe(
            Layer.provide(Layer.succeed(StorageHealth, makeStorageHealth())),
            Layer.provideMerge(logs),
          ),
        ),
      );
    });
  });

  it.effect("are kept when it is mended before one comes", () =>
    Effect.gen(function* () {
      const harness = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T07:00:00.000Z");
        const id = yield* automationWith(daily);
        yield* sweepFor("2026-12-23T07:00:00.000Z", 0);
        harness.health.aside.set(`${Automations.workflowName(id)}@1`, "broken");
        yield* sweepFor("2026-12-23T07:30:00.000Z", 1);
        yield* publishAgain(id);
        harness.health.aside.clear();
        yield* sweepFor("2026-12-23T08:00:00.000Z", 1);
        assert.lengthOf(harness.started, 1);
        assert.deepStrictEqual(yield* missed, []);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

/** Makes the versions of `id` what a server cannot read. The next one to start reads them anew. */
const unreadable = (id: AutomationId, graph: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`UPDATE automation_versions SET graph_json = ${graph} WHERE automation_id = ${id}`,
  );

describe("a version that cannot be read", () => {
  const notes = Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly code: string; readonly item: string | null }>`
      SELECT json_extract(about_json, '$.code') AS "code",
        json_extract(about_json, '$.item.name') AS "item"
      FROM automation_events ORDER BY event_id
    `,
  );
  /** A bot's change to version 1 and the draft at `revision`, applied by the owner. */
  const applied = Effect.fnUntraced(
    function* (id: AutomationId, graph: AutomationGraph, revision: number) {
      const sql = yield* SqlClient.SqlClient;
      const review = yield* AutomationReview.AutomationReview;
      const now = "2026-12-23T09:11:00.000Z";
      yield* sql`
        INSERT INTO automation_proposals (
          proposal_id, automation_id, bot_id, thread_id, name, graph_json, base_revision,
          base_version, created_at, updated_at
        ) VALUES (
          ${id}, ${id}, 'hugo', 'thread', '', ${JSON.stringify(graph)}, ${revision}, 1, ${now},
          ${now}
        )
      `;
      const { stamp } = yield* review.get({ id }, true);
      yield* review.apply({ id, stamp }, true);
    },
    Effect.provide(
      AutomationReview.layer.pipe(
        Layer.provide(
          Layer.merge(
            Digest.layerWebCrypto,
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(null),
            }),
          ),
        ),
      ),
    ),
  );
  const stillWatches = JSON.stringify({ trigger: opened("project-1"), steps: ["x"] });

  it.effect.each([
    ["what it watches is read", stillWatches, "project-1", ["1", "2", "4"], "publish"],
    ["the draft watches another project", stillWatches, "project-2", ["4"], "publish"],
    ["nothing of it is read", "{}", "project-1", ["4"], "publish"],
    ["a bot's change watches the same", stillWatches, "project-1", ["1", "2", "4"], "apply"],
    ["a bot's change watches another project", stillWatches, "project-2", ["4"], "apply"],
  ] as const)(
    "published over, loses no start without a word: %s",
    ([, graph, project, keys, how]) =>
      Effect.gen(function* () {
        const harness = yield* setup();
        const issue = (key: string, createdAt: string, on: string) =>
          harness.tracker.issues.push(issueOf({ key, createdAt, project: on }));
        const id = yield* Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T09:00:00.000Z");
          const id = yield* automationWith(opened("project-1"));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          harness.failing.unregistered = true;
          issue("1", "2026-12-23T09:02:00.000Z", "project-1");
          yield* sweepFor("2026-12-23T09:02:00.000Z", 3);
          yield* unreadable(id, graph);
          return id;
        }).pipe(Effect.provide(harness.layer));
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const automations = yield* Automations.Automations;
          issue("2", "2026-12-23T09:10:00.000Z", "project-1");
          yield* sweepFor("2026-12-23T09:11:00.000Z", 3);
          harness.failing.unregistered = false;
          harness.health.aside.set(`${Automations.workflowName(id)}@1`, "unreadable");
          const { draft } = yield* automations.find({ id });
          const next = { ...draft.graph, trigger: opened(project) };
          const isLost = keys.length === 1;
          if (how === "publish") {
            const saved = yield* automations.updateDraft({
              id,
              graph: next,
              revision: draft.revision,
            });
            const [line] = (yield* runs.list).automations;
            assert.deepInclude(line, { cannotStart: "publish" });
            assert.strictEqual(line?.publishGivesUp, isLost ? true : undefined);
            yield* runs.publish(
              { id, baseVersion: 1, revision: saved.draft?.revision ?? -1 },
              true,
            );
          } else {
            // The owner's draft still watches what the version did.
            yield* applied(id, next, draft.revision);
          }
          yield* sweepFor("2026-12-23T09:15:00.000Z", 3);
          issue("4", "2026-12-23T09:20:00.000Z", project);
          yield* sweepFor("2026-12-23T09:21:00.000Z", 3);
          assert.deepStrictEqual(startedOn(harness.started), keys.map(Number));
          assert.deepStrictEqual(
            yield* notes,
            isLost
              ? [
                  { code: "droppedByPublishing", item: "VEL-1" },
                  { code: "notReadMeanwhile", item: null },
                ]
              : [],
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("published over, keeps the place of each source, one of them down", () =>
    Effect.gen(function* () {
      const harness = yield* setup();
      const { started, tracker } = harness;
      const open = (number: number, repository: string, createdAt: string) =>
        tracker.pullRequests.push(pullRequestOf({ number, repository, createdAt }));
      const trigger = { type: "pullRequestOpened", project: "project-1" } as const;
      const places = Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`SELECT * FROM automation_watch_sources ORDER BY source`,
      );
      tracker.repositories.push("acme/api");
      const { id, kept } = yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(trigger);
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.muted.add("acme/api");
        open(1, "acme/web", "2026-12-23T09:02:00.000Z");
        open(2, "acme/api", "2026-12-23T09:03:00.000Z");
        yield* sweepFor("2026-12-23T09:04:00.000Z", 2);
        yield* unreadable(id, JSON.stringify({ trigger, steps: ["x"] }));
        return { id, kept: yield* places };
      }).pipe(Effect.provide(harness.layer));
      assert.lengthOf(kept, 2);
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        open(3, "acme/web", "2026-12-23T09:10:00.000Z");
        yield* sweepFor("2026-12-23T09:11:00.000Z", 2);
        yield* runs.publish({ id, baseVersion: 1, revision: 0 }, true);
        assert.deepStrictEqual(yield* places, kept);
        yield* sweepFor("2026-12-23T09:20:00.000Z", 2);
        tracker.muted.clear();
        yield* sweepFor("2026-12-23T09:40:00.000Z", 5);
        assert.deepStrictEqual(
          started.map(({ key }) => /acme\/(.+)$/.exec(key)?.[1]),
          ["web/pull/1", "web/pull/3", "api/pull/2"],
        );
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("paused by a person, says nothing is given up", () =>
    Effect.gen(function* () {
      const harness = yield* setup();
      const id = yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        yield* (yield* AutomationRuns.AutomationRuns).setEnabled({ id, enabled: false });
        yield* unreadable(id, "{}");
        return id;
      }).pipe(Effect.provide(harness.layer));
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        harness.health.aside.set(`${Automations.workflowName(id)}@1`, "unreadable");
        assert.notProperty((yield* runs.list).automations[0], "publishGivesUp");
        yield* runs.publish({ id, baseVersion: 1, revision: 0 }, true);
        assert.deepStrictEqual(yield* notes, []);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.each(["no JSON", "{}", '{"steps":["x"]}', '{"steps":"abc"}'])(
    "that ran within the hour stops no other with a bot: %s",
    (graph) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        const issuesAt = yield* Effect.gen(function* () {
          const { id, issuesAt } = yield* pausedBot(harness.tracker);
          const automations = yield* Automations.Automations;
          const other = yield* automations.create({
            name: "Relecture",
            graph: (yield* automations.find({ id })).draft.graph,
          });
          yield* automations.publish({ id: other.id, baseVersion: null, revision: 0 });
          yield* automations.setEnabled({ id: other.id, enabled: true });
          yield* unreadable(id, graph);
          return issuesAt;
        }).pipe(Effect.provide(harness.layer));
        yield* Effect.gen(function* () {
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          issuesAt("2026-12-23T09:05:00.000Z", 1, 1);
          yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
          assert.deepStrictEqual(startedOn(harness.started), [1]);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.each(["no JSON", "{}", '{"steps":["x"]}', '{"steps":"abc"}'])(
    "still counts among the sixty bot starts an hour of this machine: %s",
    (graph) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        const { id, issuesAt } = yield* Effect.gen(function* () {
          const paused = yield* pausedBot(harness.tracker);
          const automations = yield* Automations.Automations;
          const sql = yield* SqlClient.SqlClient;
          const loop = yield* automations.find({ id: paused.id });
          const other = yield* automations.create({ name: "Relecture", graph: loop.draft.graph });
          yield* automations.publish({ id: other.id, baseVersion: null, revision: 0 });
          yield* automations.setEnabled({ id: other.id, enabled: true });
          // Twenty already, and thirty-nine more: one short of what the machine takes.
          yield* sql`
            WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 39)
            INSERT INTO workflow_runs (
              run_id, workflow, version, engine_tag, idempotency_key, title, status,
              started_at, updated_at, ended_at
            )
            SELECT 'more-' || i, ${Automations.workflowName(paused.id)}, 1, 'tag', 'more-' || i,
              'loop', 'succeeded', '2026-12-23T09:00:30.000Z', '2026-12-23T09:00:30.000Z',
              '2026-12-23T09:00:30.000Z'
            FROM n
          `;
          yield* unreadable(paused.id, graph);
          return { id: other.id, issuesAt: paused.issuesAt };
        }).pipe(Effect.provide(harness.layer));
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          issuesAt("2026-12-23T09:05:00.000Z", 1, 2);
          yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
          assert.deepStrictEqual(startedOn(harness.started), [1]);
          const { enabled } = yield* (yield* Automations.Automations).find({ id });
          assert.isFalse(enabled);
          assert.deepStrictEqual(
            (yield* runs.events({ id })).events.map(({ about }) => about),
            [
              {
                code: "tooManyStartsHere",
                count: 60,
                busiest: [
                  { name: "Tri", count: 59 },
                  { name: "Relecture", count: 1 },
                ],
              },
            ],
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.each(["no JSON", "{}", '{"steps":["x"]}', '{"steps":"abc"}'])(
    "still counts before another makes the starts it kept: %s",
    (graph) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        const { full, waits } = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const full = yield* pausedBot(harness.tracker);
          const waits = yield* pausedBot(harness.tracker);
          waits.issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          // Sixty bot starts here in the hour before it is on again, all of the one to break.
          yield* sql`
            WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60)
            INSERT INTO workflow_runs (
              run_id, workflow, version, engine_tag, idempotency_key, title, status,
              started_at, updated_at, ended_at
            )
            SELECT 'more-' || i, ${Automations.workflowName(full.id)}, 1, 'tag', 'more-' || i,
              'loop', 'succeeded', '2026-12-23T11:00:00.000Z', '2026-12-23T11:00:00.000Z',
              '2026-12-23T11:00:00.000Z'
            FROM n
          `;
          yield* unreadable(full.id, graph);
          return { full: full.id, waits: waits.id };
        }).pipe(Effect.provide(harness.layer));
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* at("2026-12-23T11:30:00.000Z");
          yield* runs.setEnabled({ id: waits, enabled: true });
          yield* sweepFor("2026-12-23T11:30:30.000Z", 28);
          assert.lengthOf(harness.started, 0);
          yield* sweepFor("2026-12-23T12:01:00.000Z", 2);
          assert.deepStrictEqual(startedOn(harness.started), [0, 1, 2]);
          assert.isFalse(harness.started.some(({ key }) => key.includes(full)));
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("is turned on with starts it kept, without an error", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      const id = yield* Effect.gen(function* () {
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* unreadable(id, "{}");
        return id;
      }).pipe(Effect.provide(harness.layer));
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const { enabled } = yield* runs.setEnabled({ id, enabled: true });
        assert.isTrue(enabled);
        const [line] = (yield* runs.list).automations;
        assert.isTrue(line?.enabled);
        assert.strictEqual(line?.heldStarts, 3);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("is deleted though its draft cannot be read either, and its runs are stopped", () =>
    Effect.gen(function* () {
      const harness = yield* setup();
      const id = yield* Effect.gen(function* () {
        yield* runMigrations();
        const id = yield* automationWith(opened("project-1"));
        yield* running(id, 1);
        yield* unreadable(id, "{}");
        yield* (yield* SqlClient.SqlClient)`UPDATE automations SET draft_json = '{}'`;
        return id;
      }).pipe(Effect.provide(harness.layer));
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        assert.deepStrictEqual(yield* runs.delete({ id }), { stoppedRuns: 1 });
        assert.deepStrictEqual(harness.cancelled, ["held-0"]);
        assert.deepStrictEqual((yield* runs.list).automations, []);
        assert.strictEqual(
          (yield* Effect.flip(runs.delete({ id })))._tag,
          "AutomationNotFoundError",
        );
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("on again with starts it kept, leaves the list readable", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      const id = yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        issuesAt("2026-12-23T09:01:00.000Z", 0, 45);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* unreadable(id, "{}");
        return id;
      }).pipe(Effect.provide(harness.layer));
      yield* Effect.gen(function* () {
        const [line] = (yield* (yield* AutomationRuns.AutomationRuns).list).automations;
        assert.deepInclude(line, { id, enabled: true, heldStarts: 25 });
        assert.notProperty(line, "releasing");
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.each([
    ["what the draft watches", "project-1", true],
    ["another project", "project-2", false],
  ] as const)(
    "published over while a pause kept starts of %s, says whether they go, and does it",
    ([, project, keeps]) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        const id = yield* Effect.gen(function* () {
          const { id, issuesAt } = yield* pausedBot(harness.tracker);
          issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          yield* unreadable(id, "{}");
          return id;
        }).pipe(Effect.provide(harness.layer));
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const automations = yield* Automations.Automations;
          harness.health.aside.set(`${Automations.workflowName(id)}@1`, "unreadable");
          const { draft } = yield* automations.find({ id });
          const saved = yield* automations.updateDraft({
            id,
            graph: { ...draft.graph, trigger: opened(project) },
            revision: draft.revision,
          });
          const [line] = (yield* runs.list).automations;
          assert.deepInclude(line, { publishGivesUp: true, heldStarts: 3 });
          assert.strictEqual(line?.publishKeepsHeld, keeps ? true : undefined);
          yield* at("2026-12-23T11:00:00.000Z");
          yield* runs.publish({ id, baseVersion: 1, revision: saved.draft?.revision ?? -1 }, true);
          yield* runs.setEnabled({ id, enabled: true });
          yield* sweepFor("2026-12-23T11:01:00.000Z", 2);
          assert.deepStrictEqual(startedOn(harness.started), keeps ? [0, 1, 2] : []);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.each([
    ["what the draft watches", "project-1", undefined],
    ["another project", "project-2", true],
  ] as const)(
    "paused by a person with starts kept of %s, says whether publishing gives them up",
    ([, project, givesUp]) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        const id = yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const { id, issuesAt } = yield* pausedBot(harness.tracker);
          issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          // It reads nothing more: only what it kept is left to lose.
          yield* runs.setEnabled({ id, enabled: false });
          yield* unreadable(id, "{}");
          return id;
        }).pipe(Effect.provide(harness.layer));
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const automations = yield* Automations.Automations;
          harness.health.aside.set(`${Automations.workflowName(id)}@1`, "unreadable");
          const { draft } = yield* automations.find({ id });
          yield* automations.updateDraft({
            id,
            graph: { ...draft.graph, trigger: opened(project) },
            revision: draft.revision,
          });
          const [line] = (yield* runs.list).automations;
          assert.deepInclude(line, { heldStarts: 3, cannotStart: "publish" });
          assert.strictEqual(line?.publishGivesUp, givesUp);
          assert.notProperty(line, "publishKeepsHeld");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.each(["no JSON", '{"trigger":{"type":5}}'])(
    "keeps no other from telling that its service came back: %s",
    (graph) =>
      Effect.gen(function* () {
        const harness = yield* setup();
        const id = yield* Effect.gen(function* () {
          yield* runMigrations();
          yield* at("2026-12-23T09:00:00.000Z");
          const id = yield* automationWith(opened("project-1"));
          yield* automationWith(opened("project-1"));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          harness.tracker.failing.reads = "The Linear account was disconnected.";
          yield* sweepFor("2026-12-23T09:02:00.000Z", 5);
          yield* unreadable(id, graph);
          return id;
        }).pipe(Effect.provide(harness.layer));
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          harness.tracker.failing.reads = null;
          yield* sweepFor("2026-12-23T09:20:00.000Z", 40);
          const others = (yield* runs.list).automations.filter((each) => each.id !== id);
          assert.deepStrictEqual(
            others.map((each) => each.problem),
            [undefined],
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );
});

/** The same as `republish`, as a person does it: what it now waits for is read at once. */
const publishAgain = (id: AutomationId, trigger: AutomationGraph["trigger"]) =>
  Effect.gen(function* () {
    const automations = yield* Automations.Automations;
    const runs = yield* AutomationRuns.AutomationRuns;
    const current = yield* automations.find({ id });
    const saved = yield* automations.updateDraft({
      id,
      graph: { ...current.draft.graph, trigger },
      revision: current.draft.revision,
    });
    yield* runs.publish(
      { id, baseVersion: current.publishedVersion, revision: saved.draft?.revision ?? -1 },
      true,
    );
  });

describe("a version published while starts wait", () => {
  const NOTHING = { starts: 0, deletesAddress: false, isMoreUnread: false };
  /** What waits, and what the history says of what was given up, as `code` and how many. */
  const waiting = Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      SELECT start_key FROM automation_held_starts UNION ALL SELECT start_key FROM automation_retries
      ORDER BY start_key
    `,
  );
  const givenUp = Effect.map(
    Effect.flatMap(
      SqlClient.SqlClient,
      (sql) => sql<{ readonly code: string; readonly count: number | null }>`
        SELECT json_extract(about_json, '$.code') AS "code",
          json_extract(about_json, '$.count') AS "count"
        FROM automation_events ORDER BY event_id
      `,
    ),
    (rows) =>
      rows
        .filter(({ code }) => /ByPublishing|notRead/.test(code))
        .map(({ code, count }) => [code, count]),
  );
  /** Changes the draft, and gives what publishing it takes. */
  const drafted = Effect.fnUntraced(function* (
    id: AutomationId,
    change: Pick<AutomationGraph, "trigger"> | Pick<AutomationGraph, "steps">,
  ) {
    const automations = yield* Automations.Automations;
    const { draft, publishedVersion } = yield* automations.find({ id });
    const saved = yield* automations.updateDraft({
      id,
      graph: { ...draft.graph, ...change },
      revision: draft.revision,
    });
    return { id, baseVersion: publishedVersion, revision: saved.draft?.revision ?? -1 };
  });
  /** Three issues of project-1 wait, as a pause kept them. */
  const threeHeld = Effect.fnUntraced(function* (
    tracker: ReturnType<typeof fakeTracker>,
    trigger?: AutomationGraph["trigger"],
  ) {
    const paused = yield* pausedBot(tracker, trigger);
    paused.issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
    yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
    assert.lengthOf(yield* waiting, 3);
    return paused;
  });

  it.effect("never makes those it said it gave up, even back to what started them", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const { id, listed } = yield* threeHeld(harness.tracker);
        // One more, kept for what started it two versions ago, by a server that deleted nothing.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO automation_held_starts VALUES
            (${id}, 'older', '{}', 'pullRequestOpened:project-9', '2026-12-23T08:00:00.000Z')
        `;
        const input = yield* drafted(id, { trigger: opened("project-2") });
        const told = yield* runs.publishLoss(id);
        assert.deepStrictEqual(told, { ...NOTHING, starts: 4 });
        // Read, and not agreed to: all is as it was.
        assert.lengthOf(yield* waiting, 4);
        assert.deepStrictEqual(yield* givenUp, []);
        assert.strictEqual((yield* listed)?.publishedVersion, 1);

        yield* runs.publish({ ...input, agreed: told }, true);
        assert.deepStrictEqual(yield* waiting, []);
        assert.strictEqual((yield* listed)?.heldStarts, 0);
        assert.deepStrictEqual(yield* givenUp, [["droppedByPublishing", 4]]);
        yield* publishAgain(id, opened("project-1"));
        yield* at("2026-12-23T11:00:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T11:01:00.000Z", 5);
        assert.deepStrictEqual(harness.started, []);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("gives up none when nothing of what starts it changes", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const { id } = yield* threeHeld(harness.tracker);
        const before = yield* waiting;
        const input = yield* drafted(id, {
          steps: [
            { id: "sort", title: "Autre", type: "bot", bot: "bot-1", brief: [{ text: "Lis" }] },
          ],
        });
        assert.deepStrictEqual(yield* runs.publishLoss(id), NOTHING);
        yield* runs.publish({ ...input, agreed: NOTHING }, true);
        assert.deepStrictEqual(yield* waiting, before);
        assert.deepStrictEqual(yield* givenUp, []);
        yield* at("2026-12-23T11:00:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T11:01:00.000Z", 3);
        assert.deepStrictEqual(startedOn(harness.started), [0, 1, 2]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("counts a start it was to try again, and never makes it", () =>
    Effect.gen(function* () {
      const { failing, layer, started, tracker } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        failing.stopped = true;
        tracker.issues.push(issueOf({ key: "1", createdAt: "2026-12-23T09:02:00.000Z" }));
        yield* sweepFor("2026-12-23T09:02:00.000Z", 2);
        assert.lengthOf(yield* waiting, 1);
        const input = yield* drafted(id, { trigger: opened("project-2") });
        const told = yield* runs.publishLoss(id);
        assert.deepStrictEqual(told, { ...NOTHING, starts: 1 });
        yield* runs.publish({ ...input, agreed: told }, true);
        assert.deepStrictEqual(yield* givenUp, [["droppedByPublishing", 1]]);
        failing.stopped = false;
        yield* publishAgain(id, opened("project-1"));
        yield* sweepFor("2026-12-23T09:10:00.000Z", 5);
        assert.deepStrictEqual(started, []);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("published with less agreed than it gives up, changes nothing and tells the rest", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const { id, issuesAt, listed } = yield* threeHeld(harness.tracker);
        const input = yield* drafted(id, { trigger: opened("project-2") });
        const told = yield* runs.publishLoss(id);
        issuesAt("2026-12-23T09:04:00.000Z", 3, 1);
        yield* sweepFor("2026-12-23T09:05:00.000Z", 1);
        const before = yield* waiting;
        assert.lengthOf(before, 4);
        const refused = yield* Effect.flip(runs.publish({ ...input, agreed: told }, true));
        assert.deepInclude(refused, {
          _tag: "AutomationLossError",
          loss: { ...NOTHING, starts: 4 },
        });
        assert.deepStrictEqual(yield* waiting, before);
        assert.deepStrictEqual(yield* givenUp, []);
        assert.strictEqual((yield* listed)?.publishedVersion, 1);
        // An older app asks nothing, and publishes as it did: the history says what went.
        yield* runs.publish(input, true);
        assert.deepStrictEqual(yield* givenUp, [["droppedByPublishing", 4]]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.each(["automation_events", "automation_versions"])(
    "cut short as it writes %s, publishes nothing and gives up nothing",
    (table) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const sql = yield* SqlClient.SqlClient;
          const { id, listed } = yield* threeHeld(harness.tracker);
          const before = yield* waiting;
          const input = yield* drafted(id, { trigger: opened("project-2") });
          yield* sql`
            CREATE TRIGGER full BEFORE INSERT ON ${sql(table)}
            BEGIN SELECT RAISE(ABORT, 'The disk is full.'); END
          `;
          const refused = yield* Effect.flip(runs.publish(input, true));
          assert.strictEqual(refused._tag, "AutomationStorageError");
          yield* sql`DROP TRIGGER full`;
          assert.deepStrictEqual(yield* waiting, before);
          assert.deepStrictEqual(yield* givenUp, []);
          assert.strictEqual((yield* listed)?.publishedVersion, 1);
          yield* runs.publish(input, true);
          assert.deepStrictEqual(yield* waiting, []);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("gives up those a new filter leaves out, and makes the others", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const createdAt = "2026-12-23T09:01:00.000Z";
        const { id } = yield* pausedBot(harness.tracker);
        harness.tracker.issues.push(
          issueOf({ key: "1", createdAt }),
          issueOf({ key: "2", createdAt, labels: ["urgent"] }),
        );
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        const input = yield* drafted(id, {
          trigger: {
            type: "issueOpened",
            project: "project-1",
            state: "Triage",
            labels: ["urgent"],
          },
        });
        const told = yield* runs.publishLoss(id);
        assert.deepStrictEqual(told, { ...NOTHING, starts: 1 });
        yield* runs.publish({ ...input, agreed: told }, true);
        yield* publishAgain(id, opened("project-1"));
        yield* at("2026-12-23T11:00:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T11:01:00.000Z", 3);
        assert.deepStrictEqual(startedOn(harness.started), [2]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("keeps those the service did not let it check", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const { id } = yield* threeHeld(harness.tracker, changedTo("Triage"));
        yield* drafted(id, { trigger: changedTo("Done") });
        // Of another project, whatever the service says.
        yield* sql`
          UPDATE automation_held_starts SET watched = 'issueChanged:project-9'
          WHERE start_key = (SELECT MIN(start_key) FROM automation_held_starts)
        `;
        assert.strictEqual((yield* runs.publishLoss(id)).starts, 3);
        // Past the time its names are kept.
        yield* TestClock.adjust("10 minutes");
        harness.tracker.failing.names = "Linear does not answer.";
        assert.strictEqual((yield* runs.publishLoss(id)).starts, 1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("says that more came in that it could not read, only when something may have", () =>
    Effect.gen(function* () {
      const { layer, tracker } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        const input = yield* drafted(id, { trigger: opened("project-2") });
        assert.deepStrictEqual(yield* runs.publishLoss(id), NOTHING);
        tracker.failing.reads = "Linear does not answer.";
        yield* sweepFor("2026-12-23T09:02:00.000Z", 5);
        assert.deepStrictEqual(yield* runs.publishLoss(id), { ...NOTHING, isMoreUnread: true });
        const refused = yield* Effect.flip(runs.publish({ ...input, agreed: NOTHING }, true));
        assert.strictEqual(refused._tag, "AutomationLossError");
        tracker.failing.reads = null;
        yield* runs.publish(input, true);
        assert.deepStrictEqual(yield* givenUp, [["notReadBefore", null]]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("as one of them goes, that one goes and the others are given up: none is both", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const { id } = yield* threeHeld(harness.tracker);
        const input = yield* drafted(id, { trigger: opened("project-2") });
        yield* at("2026-12-23T11:00:00.000Z");
        harness.gate.entered = yield* Deferred.make<void>();
        harness.gate.open = yield* Deferred.make<void>();
        const turningOn = yield* Effect.forkChild(runs.setEnabled({ id, enabled: true }));
        yield* Deferred.await(harness.gate.entered);
        const publishing = yield* Effect.forkChild(runs.publish(input, true));
        for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
        // It waits for the one under way.
        assert.lengthOf(yield* waiting, 3);
        yield* Deferred.succeed(harness.gate.open, undefined);
        yield* Fiber.join(publishing);
        yield* Fiber.join(turningOn);
        yield* sweepFor("2026-12-23T11:01:00.000Z", 3);
        const went = harness.started.length;
        assert.isAtLeast(went, 1);
        assert.deepStrictEqual(
          yield* givenUp,
          went === 3 ? [] : [["droppedByPublishing", 3 - went]],
        );
        assert.deepStrictEqual(yield* waiting, []);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});

describe("a trigger on a change, published to wait for something else", () => {
  const old = "2026-12-20T00:00:00.000Z";
  const change = (change: "state" | "label" | "assignee", to: string, team?: string) =>
    ({
      type: "issueChanged",
      project: "project-1",
      change,
      to,
      ...(team === undefined ? {} : { team }),
    }) satisfies AutomationGraph["trigger"];
  const ada = { login: "ada", name: null, avatarUrl: null };

  it.effect.each([
    { what: "state", from: change("state", "Triage"), to: change("state", "Todo") },
    { what: "label", from: change("label", "bug"), to: change("label", "urgent") },
    { what: "person", from: change("assignee", "bob"), to: change("assignee", "ada") },
    { what: "field", from: change("label", "bug"), to: change("state", "Todo") },
    {
      what: "team",
      from: change("state", "Todo", "OPS"),
      to: change("state", "Todo", "VEL"),
    },
  ])("another $what: starts none already there, and those that come to it", ({ from, to }) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const there = (key: string, updatedAt: string) => ({
          ...issueOf({ key, createdAt: old, updatedAt, state: "Todo", labels: ["urgent"] }),
          assignees: [ada],
        });
        tracker.issues.push(there("0", old), moved("1", old, old, "Backlog"));
        const id = yield* automationWith(from);
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        yield* at("2026-12-23T09:02:00.000Z");
        yield* publishAgain(id, to);
        tracker.issues[0] = there("0", "2026-12-23T09:02:30.000Z");
        yield* sweepFor("2026-12-23T09:03:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), []);
        tracker.issues[1] = there("1", "2026-12-23T09:04:30.000Z");
        yield* sweepFor("2026-12-23T09:05:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), [1]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("the same, reads on: what came just before it was published still starts it", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(moved("0", old, old, "Backlog"));
        const id = yield* automationWith(changedTo("Todo"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.issues[0] = moved("0", old, "2026-12-23T09:01:30.000Z", "Todo");
        yield* at("2026-12-23T09:01:40.000Z");
        yield* publishAgain(id, changedTo("Todo"));
        yield* sweepFor("2026-12-23T09:03:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), [0]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("is not published when its place cannot be forgotten with it", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(moved("0", old, old, "Backlog"));
        const id = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        yield* sql`
          CREATE TRIGGER stopped BEFORE DELETE ON automation_watches
          BEGIN SELECT RAISE(ABORT, 'stopped'); END
        `;
        yield* Effect.flip(publishAgain(id, changedTo("Todo")));
        assert.strictEqual((yield* automations.find({ id })).publishedVersion, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("during a try, starts none of the next on the version before", () =>
    Effect.gen(function* () {
      const { started, failing, gate, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(moved("0", old, old, "Backlog"), moved("1", old, old, "Backlog"));
        const id = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.issues[0] = moved("0", old, "2026-12-23T09:01:10.000Z");
        tracker.issues[1] = moved("1", old, "2026-12-23T09:01:20.000Z");
        failing.starts = 2;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 0);
        gate.entered = yield* Deferred.make<void>();
        gate.open = yield* Deferred.make<void>();
        yield* at("2026-12-23T09:03:00.000Z");
        const reading = yield* Effect.forkChild(runs.sweep);
        yield* Deferred.await(gate.entered);
        yield* republish(id, changedTo("Todo"));
        yield* Deferred.succeed(gate.open, undefined);
        yield* Fiber.join(reading);
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("from a state gone to a person, no longer says the state is gone", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        const problem = Effect.map(automations.list, (list) => list.automations[0]?.problem);
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.can.states = ["Backlog", "Todo"];
        yield* sweepFor("2026-12-23T09:02:00.000Z", 5);
        assert.strictEqual(yield* problem, "missingState");
        yield* publishAgain(id, change("assignee", "ada"));
        yield* sweepFor("2026-12-23T09:08:00.000Z", 1);
        assert.isUndefined(yield* problem);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("drops a start waiting to be tried again that no longer matches, and says so", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        tracker.issues.push(moved("0", old, old, "Backlog"));
        const id = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.issues[0] = moved("0", old, "2026-12-23T09:01:10.000Z");
        failing.starts = 1;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 0);
        yield* publishAgain(id, changedTo("Todo"));
        yield* sweepFor("2026-12-23T09:03:00.000Z", 1);
        assert.lengthOf(started, 0);
        const { events: said } = yield* runs.events({ id });
        assert.deepStrictEqual(
          said.map((event) => event.about?.code),
          ["droppedByPublishing"],
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect.each([
    { during: "its first read", project: "project-1", first: true },
    { during: "a later read", project: "project-1", first: false },
    { during: "its first read, on another project", project: "project-2", first: true },
  ])("during $during, keeps the new list", ({ project, first }) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        const issue = (updatedAt: string, state: string) =>
          issueOf({ key: "0", createdAt: old, updatedAt, state, project });
        tracker.issues.push(issue(old, first ? "Todo" : "Backlog"));
        const id = yield* automationWith(changedTo("Triage"));
        if (!first) {
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          tracker.issues[0] = issue("2026-12-23T09:01:30.000Z", "Todo");
        }
        tracker.once.listed = publishAgain(id, changedTo("Todo", project)).pipe(
          Effect.provideService(Automations.Automations, automations),
          Effect.provideService(AutomationRuns.AutomationRuns, runs),
          Effect.orDie,
        );
        yield* sweepFor("2026-12-23T09:02:00.000Z", 0);
        assert.strictEqual((yield* automations.find({ id })).publishedVersion, 2);
        tracker.issues[0] = issue("2026-12-23T09:03:30.000Z", "Todo");
        yield* sweepFor("2026-12-23T09:04:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), []);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("while the same sweep reads another project, starts none for what it waited for", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        yield* at("2026-12-23T09:00:00.000Z");
        // Read first, so the other one is published between its listing and its read.
        yield* automationWith(opened("project-2"));
        tracker.issues.push(moved("0", old, old, "Triage"));
        const id = yield* automationWith(changedTo("Triage"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
        tracker.once.listed = publishAgain(id, changedTo("Todo")).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              tracker.issues[0] = moved("0", old, "2026-12-23T09:02:00.500Z", "Triage");
            }),
          ),
          Effect.provideService(Automations.Automations, automations),
          Effect.provideService(AutomationRuns.AutomationRuns, runs),
          Effect.orDie,
        );
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        assert.strictEqual((yield* automations.find({ id })).publishedVersion, 2);
        assert.deepStrictEqual(startedOn(started), []);
        tracker.issues[0] = moved("0", old, "2026-12-23T09:04:30.000Z", "Todo");
        yield* sweepFor("2026-12-23T09:05:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), [0]);
      }).pipe(Effect.provide(layer));
    }),
  );
});

describe("a read that goes far back for one automation", () => {
  it.effect.each([opened("project-1"), changedTo("Triage")])(
    "says that older ones start nothing to that one alone (%o)",
    (trigger) =>
      Effect.gen(function* () {
        const { tracker, layer } = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* at("2026-12-23T09:00:00.000Z");
          const late = yield* automationWith(trigger);
          const upToDate = yield* automationWith(trigger);
          yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
          yield* running(late, AutomationRuns.QUEUED_AT_MOST + 1);
          for (const [index, minute] of ["02", "04", "06"].entries()) {
            for (let each = 0; each < 400; each++) {
              tracker.issues.push(
                issueOf({
                  key: String(index * 400 + each),
                  createdAt: `2026-12-23T09:${minute}:00.${String(each).padStart(3, "0")}Z`,
                }),
              );
            }
            yield* sweepFor(`2026-12-23T09:${minute}:30.000Z`, 0);
          }
          yield* endRuns;
          yield* sweepFor("2026-12-23T09:08:00.000Z", 1);
          const codes = Effect.fnUntraced(function* (id: AutomationId) {
            return (yield* runs.events({ id })).events.map((event) => event.about?.code);
          });
          assert.include(yield* codes(late), "readIncomplete");
          assert.deepStrictEqual(yield* codes(upToDate), []);
        }).pipe(Effect.provide(layer));
      }),
  );
});

describe("a start that keeps failing", () => {
  const minutesAfter = (from: string, minutes: number) =>
    DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(from), { minutes }));
  /** Sweeps every five minutes, for what lasts a day. */
  const sweepsUntil = Effect.fnUntraced(function* (from: string, to: string) {
    const runs = yield* AutomationRuns.AutomationRuns;
    for (let now = from; now <= to; now = minutesAfter(now, 5)) {
      yield* at(now);
      yield* runs.sweep;
    }
  });
  const codes = Effect.fnUntraced(function* (id: AutomationId) {
    const { events: said } = yield* (yield* AutomationRuns.AutomationRuns).events({ id });
    return said.flatMap(({ about, count }) =>
      about?.code === "stillFailing" || about?.code === "gaveUp" ? [[about.code, count]] : [],
    );
  });
  /** A run of another automation; `taken`: the engine took it, so it has a step. */
  const anotherRan = Effect.fnUntraced(function* (startedAt: string, taken: boolean) {
    const sql = yield* SqlClient.SqlClient;
    const runId = `other-${startedAt}`;
    yield* sql`
      INSERT INTO workflow_runs (
        run_id, workflow, version, engine_tag, idempotency_key, title, status,
        started_at, updated_at
      ) VALUES (
        ${runId}, 'automation:another', 1, 'tag', ${runId}, 'run', 'running',
        ${startedAt}, ${startedAt}
      )
    `;
    if (!taken) return;
    yield* sql`
      INSERT INTO workflow_steps (run_id, name, kind, status, attempts, started_at)
      VALUES (${runId}, 'tell', 'step', 'succeeded', 1, ${startedAt})
    `;
  });
  const items = (from: number, count: number) => numbers(from, count).map((key) => `VEL-${key}`);

  it.effect("six in front cost the others an hour in all, and are given up after their own", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 8);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.items = items(0, 6);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 58);
        assert.lengthOf(harness.started, 0);
        yield* sweepFor("2026-12-23T10:05:00.000Z", 3);
        assert.deepStrictEqual(startedOn(harness.started), [6, 7]);
        // The first goes with the next that comes, and the others once they have had their hour.
        assert.strictEqual((yield* listed)?.heldStarts, 6);
        issuesAt("2026-12-23T10:09:00.000Z", 8, 1);
        yield* sweepFor("2026-12-23T10:10:00.000Z", 48);
        assert.deepStrictEqual(startedOn(harness.started), [6, 7, 8]);
        assert.strictEqual((yield* listed)?.heldStarts, 5);
        yield* sweepFor("2026-12-23T11:00:00.000Z", 20);
        assert.strictEqual((yield* listed)?.heldStarts, 0);
        assert.deepStrictEqual((yield* codes(id))[0], ["gaveUp", 6]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  /** While `use` goes on, no line can be written in the history. */
  const withoutHistory = <A, E, R>(use: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        CREATE TRIGGER unsaid BEFORE INSERT ON automation_events
        BEGIN SELECT RAISE(ABORT, 'unsaid'); END
      `;
      const used = yield* use;
      yield* sql`DROP TRIGGER unsaid`;
      return used;
    });
  const waitingIn = (table: "automation_held_starts" | "automation_retries") =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return (yield* sql`SELECT 1 FROM ${sql(table)}`).length;
    });

  it.effect.each(["given up", "no longer matching", "dropped"] as const)(
    "a kept one is %s only once its history says so",
    (how) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { id, issuesAt } = yield* pausedBot(harness.tracker);
          const runs = yield* AutomationRuns.AutomationRuns;
          issuesAt("2026-12-23T09:01:00.000Z", 0, 1);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          yield* at("2026-12-23T09:05:00.000Z");
          if (how === "given up") harness.failing.refused = Infinity;
          if (how === "no longer matching") yield* republish(id, opened("project-2"));
          const held = how === "dropped" ? ({ held: "drop" } as const) : {};
          const turnOn = runs.setEnabled({ id, enabled: true, ...held });
          if (how === "given up") yield* turnOn;
          yield* withoutHistory(
            Effect.gen(function* () {
              if (how === "given up") yield* sweepFor("2026-12-23T09:06:00.000Z", 65);
              else if (how === "dropped") yield* Effect.flip(turnOn);
              // Turned on all the same, what it kept waits for the next look.
              else yield* turnOn;
            }),
          );
          assert.strictEqual(yield* waitingIn("automation_held_starts"), 1);
          if (how === "given up") yield* sweepFor("2026-12-23T10:12:00.000Z", 1);
          else yield* turnOn;
          assert.strictEqual(yield* waitingIn("automation_held_starts"), 0);
          assert.strictEqual(
            (yield* runs.events({ id })).events[0]?.about?.code,
            { "given up": "gaveUp", "no longer matching": "noLongerMatches", dropped: "dropped" }[
              how
            ],
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.each(["given up", "no longer matching"] as const)(
    "one tried again is %s only once its history says so",
    (how) =>
      Effect.gen(function* () {
        const harness = yield* setup();
        yield* Effect.gen(function* () {
          yield* runMigrations();
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* at("2026-12-23T09:00:00.000Z");
          const id = yield* automationWith(changedTo("Triage"));
          const createdAt = "2026-12-23T08:00:00.000Z";
          harness.tracker.issues.push(moved("0", createdAt, createdAt, "Backlog"));
          yield* sweepFor("2026-12-23T09:00:00.000Z", 1);
          harness.tracker.issues[0] = moved("0", createdAt, "2026-12-23T09:01:10.000Z");
          harness.failing.refused = Infinity;
          yield* sweepFor("2026-12-23T09:02:00.000Z", 0);
          assert.strictEqual(yield* waitingIn("automation_retries"), 1);
          if (how === "no longer matching") yield* republish(id, changedTo("Todo"));
          yield* withoutHistory(sweepFor("2026-12-23T09:03:00.000Z", how === "given up" ? 65 : 1));
          assert.strictEqual(yield* waitingIn("automation_retries"), 1);
          yield* sweepFor("2026-12-23T10:09:00.000Z", 1);
          assert.strictEqual(yield* waitingIn("automation_retries"), 0);
          assert.strictEqual(
            (yield* runs.events({ id })).events[0]?.about?.code,
            how === "given up" ? "gaveUp" : "noLongerMatches",
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.each(["kept", "tried again"] as const)(
    "is said to when it is %s, though the first line about it could not be written",
    (how) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const { id, issuesAt } = yield* pausedBot(harness.tracker);
          const sql = yield* SqlClient.SqlClient;
          if (how === "tried again") {
            yield* sql`DELETE FROM workflow_runs`;
          }
          issuesAt("2026-12-23T09:01:00.000Z", 0, 1);
          if (how === "tried again") harness.failing.starts = Infinity;
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          harness.failing.starts = Infinity;
          yield* at("2026-12-23T09:05:00.000Z");
          if (how === "kept") yield* runs.setEnabled({ id, enabled: true });
          assert.strictEqual(
            yield* waitingIn(how === "kept" ? "automation_held_starts" : "automation_retries"),
            1,
          );
          yield* withoutHistory(sweepFor("2026-12-23T09:06:00.000Z", 65));
          assert.deepStrictEqual(yield* codes(id), []);
          yield* sweepFor("2026-12-23T10:12:00.000Z", 5);
          assert.deepStrictEqual(yield* codes(id), [["stillFailing", 1]]);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("is kept while nothing starts anywhere, however long, and said once", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.starts = Infinity;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepsUntil("2026-12-23T09:10:00.000Z", "2026-12-24T14:00:00.000Z");
        // Stored, and never taken by the engine: it proves nothing.
        yield* anotherRan("2026-12-24T14:01:00.000Z", false);
        yield* sweepsUntil("2026-12-24T14:05:00.000Z", "2026-12-24T14:30:00.000Z");
        assert.strictEqual((yield* listed)?.heldStarts, 3);
        assert.deepStrictEqual(yield* codes(id), [["stillFailing", 1]]);
        harness.failing.starts = 0;
        yield* sweepFor("2026-12-24T14:35:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started).toSorted(byNumber), [0, 1, 2]);
        assert.deepStrictEqual(yield* codes(id), [["stillFailing", 1]]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.each([
    { name: "short", minutes: 9 },
    { name: "longer than an hour", minutes: 80 },
  ])("because of a second outage, $name, is not given up", ({ minutes }) =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 30);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.starts = Infinity;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 174);
        harness.failing.starts = 0;
        yield* sweepFor("2026-12-23T12:01:00.000Z", 50);
        assert.lengthOf(harness.started, 20);
        harness.failing.starts = Infinity;
        yield* sweepFor("2026-12-23T12:55:00.000Z", minutes);
        assert.strictEqual((yield* listed)?.heldStarts, 10);
        harness.failing.starts = 0;
        yield* sweepFor("2026-12-23T14:20:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started).toSorted(byNumber), numbers(0, 30));
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.each(["ends", "begins"] as const)(
    "because an outage %s between its try and the next, is not given up",
    (how) =>
      Effect.gen(function* () {
        const harness = yield* setup({ recordRuns: true });
        yield* Effect.gen(function* () {
          const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
          const runs = yield* AutomationRuns.AutomationRuns;
          issuesAt("2026-12-23T09:01:00.000Z", 0, 45);
          yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
          harness.failing.starts = Infinity;
          yield* at("2026-12-23T09:05:00.000Z");
          yield* runs.setEnabled({ id, enabled: true });
          yield* sweepFor("2026-12-23T09:06:00.000Z", 84);
          harness.failing.starts = how === "ends" ? 1 : 0;
          yield* sweepFor("2026-12-23T10:31:00.000Z", 50);
          assert.lengthOf(harness.started, 20);
          if (how === "ends") harness.failing.starts = Infinity;
          else harness.failing.until = 5;
          yield* sweepFor("2026-12-23T11:32:00.000Z", 80);
          const left = how === "ends" ? 25 : 20;
          assert.strictEqual((yield* listed)?.heldStarts, left);
          harness.failing.starts = 0;
          harness.failing.until = Infinity;
          yield* sweepFor("2026-12-23T12:54:00.000Z", 125);
          assert.deepStrictEqual(startedOn(harness.started).toSorted(byNumber), numbers(0, 45));
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("is not given up when another starts just before one more outage", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.starts = Infinity;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepsUntil("2026-12-23T09:10:00.000Z", "2026-12-24T12:00:00.000Z");
        yield* anotherRan("2026-12-24T12:01:00.000Z", true);
        yield* sweepsUntil("2026-12-24T12:05:00.000Z", "2026-12-24T14:00:00.000Z");
        assert.strictEqual((yield* listed)?.heldStarts, 3);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("is not given up in an outage for what others did before its automation ran", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 22);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        // It alone fails, while another starts.
        harness.failing.starts = Infinity;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepsUntil("2026-12-23T09:10:00.000Z", "2026-12-23T10:30:00.000Z");
        for (const minute of [31, 36, 41]) {
          yield* anotherRan(`2026-12-23T10:${minute}:00.000Z`, true);
        }
        yield* sweepsUntil("2026-12-23T10:35:00.000Z", "2026-12-23T10:50:00.000Z");
        // Its automation starts the others, all in one pass.
        harness.failing.starts = 0;
        harness.failing.items = items(0, 2);
        yield* sweepFor("2026-12-23T10:55:00.000Z", 1);
        assert.lengthOf(harness.started, 20);
        // Then everything does, for more than a day, but for one start in the middle.
        harness.failing.starts = Infinity;
        yield* sweepsUntil("2026-12-23T12:00:00.000Z", "2026-12-24T12:00:00.000Z");
        yield* anotherRan("2026-12-24T12:01:00.000Z", true);
        yield* sweepsUntil("2026-12-24T12:05:00.000Z", "2026-12-24T14:00:00.000Z");
        assert.strictEqual((yield* listed)?.heldStarts, 2);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("is given up though its queue is never empty, one run at a time", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: "going" });
      yield* Effect.gen(function* () {
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 60);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.items = items(0, 2);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        // Each run goes on for five minutes, and the next begins as it ends.
        for (let round = 0; round < 36; round++) {
          yield* endRuns;
          yield* sweepFor(minutesAfter("2026-12-23T09:06:00.000Z", round * 5), 4);
        }
        const kept = yield* sql<{ readonly key: string }>`
          SELECT start_key AS key FROM automation_held_starts ORDER BY held_at, start_key
        `;
        assert.isAbove(kept.length, 20);
        assert.isFalse(kept.some(({ key }) => /VEL-[01]$/.test(key)));
        assert.strictEqual(kept.length + harness.started.length, 58);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("is given up while others start, once its automation started none for a day", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 45);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        // The last that goes does so the evening before.
        yield* sweepFor("2026-12-23T22:00:00.000Z", 0);
        assert.lengthOf(harness.started, 40);
        harness.failing.starts = Infinity;
        for (const hour of numbers(9, 13)) {
          yield* anotherRan(`2026-12-24T${String(hour).padStart(2, "0")}:30:10.000Z`, true);
        }
        yield* sweepsUntil("2026-12-24T09:30:00.000Z", "2026-12-24T21:55:00.000Z");
        assert.strictEqual((yield* listed)?.heldStarts, 5);
        yield* sweepsUntil("2026-12-24T22:00:00.000Z", "2026-12-24T22:10:00.000Z");
        assert.strictEqual((yield* listed)?.heldStarts, 0);
        assert.lengthOf(harness.started, 40);
        assert.deepStrictEqual(yield* codes(id), [
          ["gaveUp", 5],
          ["stillFailing", 1],
        ]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("counts its day from when it was turned on again, not from before the pause", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 1);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.starts = Infinity;
        yield* at("2026-12-26T09:00:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* anotherRan("2026-12-26T10:00:00.000Z", true);
        yield* sweepsUntil("2026-12-26T09:05:00.000Z", "2026-12-26T10:50:00.000Z");
        assert.strictEqual((yield* listed)?.heldStarts, 1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  // A full disk takes a statement that changes nothing: only a real write tells of it.
  it.effect("writes in each sweep while automations are off, to tell whether it still can", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup({ on: false });
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const writes = Effect.map(
          sql<{ readonly count: number }>`SELECT total_changes() AS count`,
          ([row]) => row!.count,
        );
        yield* runs.sweep;
        const before = yield* writes;
        yield* runs.sweep;
        assert.isAbove(yield* writes, before);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("leaves nothing behind a failed try, and five in a sweep write twice each", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        const stored = Effect.gen(function* () {
          const tables = yield* sql<{ readonly name: string }>`
            SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
          `;
          return yield* Effect.forEach(tables, ({ name }) =>
            // But for when the sweep last ran, which it notes under no run.
            Effect.map(
              sql`SELECT * FROM ${sql(name)}`,
              (rows) => [name, rows.filter((row) => row.run_id !== "")] as const,
            ),
          );
        });
        const writes = Effect.map(
          sql<{ readonly count: number }>`SELECT total_changes() AS count`,
          ([row]) => row!.count,
        );
        const sweepWrites = Effect.gen(function* () {
          const before = yield* writes;
          yield* runs.sweep;
          return (yield* writes) - before;
        });
        issuesAt("2026-12-23T09:01:00.000Z", 0, 8);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        // Between two reads of the project, here and below: only the kept starts write more.
        yield* at("2026-12-23T09:03:30.000Z");
        const quiet = yield* sweepWrites;
        harness.failing.items = items(0, 8);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 65);
        yield* at("2026-12-23T10:11:30.000Z");
        const before = yield* stored;
        assert.strictEqual((yield* sweepWrites) - quiet, 10);
        assert.deepStrictEqual(yield* stored, before);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("does not fail while it waits for a run going on", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 2);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.items = items(0, 1);
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 39);
        yield* running(id, 1);
        yield* sweepFor("2026-12-23T09:46:00.000Z", 74);
        yield* endRuns;
        yield* sweepFor("2026-12-23T11:01:00.000Z", 10);
        assert.lengthOf(harness.started, 0);
        yield* sweepFor("2026-12-23T11:12:00.000Z", 12);
        assert.deepStrictEqual(startedOn(harness.started), [1]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("of a read, does not fail while the queue is full", () =>
    Effect.gen(function* () {
      const { started, failing, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* sweepFor("2026-12-23T09:00:00.000Z", 0);
        tracker.issues.push(issueOf({ key: "0", createdAt: "2026-12-23T09:01:00.000Z" }));
        failing.refused = 1_000;
        yield* sweepFor("2026-12-23T09:02:00.000Z", 5);
        yield* running(id, AutomationRuns.QUEUED_AT_MOST + 1);
        yield* sweepFor("2026-12-23T09:08:00.000Z", 90);
        yield* endRuns;
        yield* sweepFor("2026-12-23T10:39:00.000Z", 2);
        failing.refused = 0;
        yield* sweepFor("2026-12-23T10:42:00.000Z", 1);
        assert.deepStrictEqual(startedOn(started), [0]);
        assert.deepStrictEqual(yield* events, []);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("turned down for less than an hour, is not given up because another started", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 2);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.refused = 1;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 1);
        assert.deepStrictEqual(startedOn(harness.started), [1, 0]);
        assert.deepStrictEqual(yield* codes(id), []);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("only because its answer was lost, starts once", () =>
    Effect.gen(function* () {
      const harness = yield* setup({ recordRuns: true });
      yield* Effect.gen(function* () {
        const { id, issuesAt, listed } = yield* pausedBot(harness.tracker);
        const runs = yield* AutomationRuns.AutomationRuns;
        issuesAt("2026-12-23T09:01:00.000Z", 0, 3);
        yield* sweepFor("2026-12-23T09:02:00.000Z", 1);
        harness.failing.answers = 2;
        yield* at("2026-12-23T09:05:00.000Z");
        yield* runs.setEnabled({ id, enabled: true });
        yield* sweepFor("2026-12-23T09:06:00.000Z", 2);
        assert.deepStrictEqual(startedOn(harness.started), [0, 1, 2]);
        assert.strictEqual((yield* listed)?.heldStarts, 0);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("while the automation is turned on without what waits, is dropped too", () =>
    Effect.gen(function* () {
      const { started, failing, gate, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* runs.sweep;
        tracker.issues.push(issueOf({ key: "0", createdAt: "2026-12-23T09:01:00.000Z" }));
        failing.gated = true;
        gate.entered = yield* Deferred.make<void>();
        gate.open = yield* Deferred.make<void>();
        yield* at("2026-12-23T09:02:00.000Z");
        const reading = yield* Effect.forkChild(runs.sweep);
        yield* Deferred.await(gate.entered);
        const turning = yield* Effect.forkChild(
          runs.setEnabled({ id, enabled: true, held: "drop" }),
          { startImmediately: true },
        );
        yield* Deferred.succeed(gate.open, undefined);
        yield* Fiber.join(reading);
        yield* Fiber.join(turning);
        failing.gated = false;
        assert.lengthOf(yield* sql`SELECT 1 FROM automation_retries`, 0);
        yield* sweepFor("2026-12-23T09:04:00.000Z", 2);
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(layer));
    }),
  );
});
