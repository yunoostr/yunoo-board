import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type AutomationGraph, ThreadId } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import * as AutomationRuns from "../automations/AutomationRuns.ts";
import * as Automations from "../automations/Automations.ts";
import {
  OLD_TASK,
  type OldTask,
  oldChange,
  oldRows,
  oldTask,
} from "../automations/testing/oldTasks.ts";
import { triedRun } from "../automations/testing/launch.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";
import { taskServerLayer } from "./testing/taskServer.ts";

const at = (time: string) => TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(time)));
const NOON = "2026-12-28T12:00:00.000Z";
const later = (seconds: number) =>
  DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(NOON), { seconds }));

/** What the thread service did, in the database it shares with the tasks, as the real one does. */
interface Sent {
  readonly command: string;
  readonly thread: string;
  readonly text: string;
}
const sentNow = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Sent>`SELECT command, thread, text FROM test_sent ORDER BY rowid`;
});

type Moment = "before" | "after";
type AtSend = (moment: Moment, text: string) => Effect.Effect<void>;

/** Takes each command once, and answers a repeat with what the first one did. */
const layerThreads = (atSend: AtSend) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const take = Effect.fnUntraced(function* (command: string, thread: string, text: string) {
        yield* atSend("before", text);
        yield* sql`
          INSERT INTO test_sent (command, thread, text) VALUES (${command}, ${thread}, ${text})
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie);
        yield* atSend("after", text);
      });
      return Layer.mergeAll(
        Layer.mock(ThreadLaunchService.ThreadLaunchService)({
          isNonGitProject: () => Effect.succeed(false),
          launch: (input) => {
            const threadId = ThreadId.make(`thread-of:${input.commandId}`);
            return Effect.as(take(input.commandId!, threadId, input.initialMessage!.text), {
              threadId,
              resumed: false,
            } as never);
          },
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          sendToThread: ({ commandId, text, threadId }) =>
            Effect.as(take(commandId, threadId, text), {} as never),
          getThreadShell: () =>
            Effect.succeed({ projectId: OLD_TASK.project_id, deletedAt: null } as never),
          getThreadRecords: () =>
            Effect.succeed({ runs: [], providerThreads: [], messages: [] } as never),
          getProjectThreadRecords: () => Effect.succeed({ runs: [] } as never),
        }),
      );
    }),
  );

type Services =
  | ScheduledTaskService.ScheduledTaskService
  | Automations.Automations
  | AutomationRuns.AutomationRuns
  | SqlClient.SqlClient
  | Scope.Scope;

/** A database on disk, left there by an earlier Yunoo, and servers that start on it. */
const machine = Effect.fnUntraced(function* (tasks: ReadonlyArray<OldTask>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-switchover-" });
  let file = path.join(directory, "0.sqlite");
  let copies = 0;
  const database = () => NodeSqliteClient.layer({ filename: file });
  yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    yield* sql`CREATE TABLE test_sent (command TEXT PRIMARY KEY, thread TEXT, text TEXT)`;
    yield* Effect.forEach(tasks, oldTask, { discard: true });
  }).pipe(Effect.provide(database()));
  return {
    /** What `use` finds on a server that is up, whose clock runs until it is down. */
    boot: <A, E>(
      use: Effect.Effect<A, E, Services>,
      {
        atSend = () => Effect.void,
        isLabsOn = false,
      }: { atSend?: AtSend; isLabsOn?: boolean } = {},
    ) =>
      use.pipe(
        Effect.scoped,
        Effect.provide(
          taskServerLayer({ automationsEnabled: isLabsOn }).pipe(
            Layer.provideMerge(layerThreads(atSend)),
            Layer.provideMerge(database()),
          ),
          { local: true },
        ),
        Effect.raceFirst(Effect.forever(TestClock.adjust("1 second"))),
        Effect.raceFirst(
          TestClock.withLive(Effect.sleep("20 seconds")).pipe(
            Effect.andThen(Effect.die(new Error("What it waits for never came."))),
          ),
        ),
      ),
    /** The power goes: the next server finds the database as it is at this very moment. */
    cutPower: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const next = path.join(directory, `${++copies}.sqlite`);
      yield* sql`VACUUM INTO ${next}`.pipe(Effect.orDie);
      file = next;
    }),
    onDisk: <A, E>(read: Effect.Effect<A, E, SqlClient.SqlClient>) =>
      Effect.suspend(() => Effect.provide(read, database(), { local: true })),
  };
});

const until = <A, E, R>(read: Effect.Effect<A, E, R>, ready: (value: A) => boolean) =>
  read.pipe(Effect.repeat({ until: ready }));

const EVERY_MINUTE = JSON.stringify({ type: "interval", everyMs: 60_000 });
const TOKEN = "address-of-the-call";
/** One of each kind, due while the server that knew nothing of automations was down. */
const KINDS = {
  interval: { ...OLD_TASK, task_id: "interval", next_run_at: later(-20) },
  fixed: {
    ...OLD_TASK,
    task_id: "fixed",
    schedule_json: JSON.stringify({
      type: "fixed_time",
      timeOfDay: DateTime.formatIso(DateTime.makeZonedUnsafe(NOON)).slice(11, 16),
      weekdays: [0, 1, 2, 3, 4, 5, 6],
    }),
    next_run_at: NOON,
    thread_mode: "fresh_session",
    thread_id: "thread:kept",
  },
  once: {
    ...OLD_TASK,
    task_id: "once",
    schedule_json: JSON.stringify({ type: "once", runAt: later(-10) }),
    next_run_at: later(-10),
    thread_mode: "new_thread",
  },
  webhook: {
    ...OLD_TASK,
    task_id: "webhook",
    prompt: "Regarde {{body.ref}}",
    schedule_json: JSON.stringify({ type: "webhook", signature: null }),
    webhook_token: TOKEN,
    thread_id: "thread:kept",
  },
} satisfies Record<string, OldTask>;
type Kind = keyof typeof KINDS;
const kinds = Object.keys(KINDS) as ReadonlyArray<Kind>;

const call = (deliveryId: string) =>
  Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (tasks) =>
    tasks.triggerWebhook({
      hookId: "webhook",
      token: TOKEN,
      method: "POST",
      query: "",
      headers: { "content-type": "application/json", "x-github-delivery": deliveryId },
      path: "/",
      body: new TextEncoder().encode('{"ref":"main"}'),
      bodyText: '{"ref":"main"}',
    }),
  );
/** What starts a task of this kind now: its time has come, or a call comes. */
const comes = (kind: Kind) => (kind === "webhook" ? call("call-1") : Effect.void);
const rowOf = (id: string) =>
  Effect.map(oldRows, (rows) => rows.find((row) => row["task_id"] === id));

it.effect("brought over, each kind starts at its time, in its thread, with Labs off", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const everyMinute = { ...KINDS.interval, schedule_json: EVERY_MINUTE };
    const { boot, onDisk } = yield* machine([...Object.values(KINDS).slice(1), everyMinute]);
    yield* boot(
      Effect.gen(function* () {
        yield* call("call-1");
        yield* until(sentNow, (sent) => sent.length === 4);
        // A minute later, the interval goes on in the thread it opened.
        yield* until(sentNow, (sent) => sent.length === 5);
      }),
    );
    const sent = yield* onDisk(sentNow);
    const of = (id: string) => sent.filter(({ command }) => command.includes(`:${id}:`));
    const [first, second] = of("interval");
    assert.strictEqual(first?.thread, `thread-of:${first?.command}`);
    assert.strictEqual(second?.thread, first?.thread);
    assert.deepStrictEqual(
      of("fixed").map(({ thread }) => thread),
      ["thread:kept"],
    );
    assert.lengthOf(of("once"), 1);
    const [called, ...again] = of("webhook");
    assert.lengthOf(again, 0);
    assert.strictEqual(called?.thread, "thread:kept");
    // What came from outside is marked so, as the earlier Yunoo did.
    assert.match(called!.text, /^Regarde <webhook-data-(\w+)>main<\/webhook-data-\1>\n/);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(
  kinds.flatMap((kind) => (["before", "after"] as const).map((when) => ({ kind, when }))),
)(
  "a power cut $when the message of the $kind task goes sends it once, not twice",
  ({ kind, when }) =>
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot, cutPower, onDisk } = yield* machine([KINDS[kind]]);
      const cut = yield* Deferred.make<void>();
      yield* boot(
        Effect.gen(function* () {
          yield* Effect.forkScoped(comes(kind));
          yield* Deferred.await(cut);
          yield* cutPower;
        }),
        {
          atSend: (moment) =>
            moment === when
              ? Deferred.succeed(cut, undefined).pipe(Effect.andThen(Effect.never))
              : Effect.void,
        },
      );
      assert.lengthOf(yield* onDisk(sentNow), when === "before" ? 0 : 1);
      // The copy an earlier Yunoo would find names this very run: it would not send it again.
      const row = yield* onDisk(rowOf(kind));
      assert.strictEqual(row?.["last_run_status"], "running");
      yield* boot(until(rowOf(kind), (now) => now?.["last_run_status"] === "succeeded"));
      const sent = yield* onDisk(sentNow);
      assert.lengthOf(sent, 1);
      const key =
        kind === "webhook"
          ? `scheduled-task:webhook:webhook:${String(row?.["last_run_webhook_delivery_id"])}`
          : `scheduled-task:${kind}:${Date.parse(String(row?.["last_run_at"]))}:scheduled`;
      assert.strictEqual(sent[0]?.command, key);
      assert.strictEqual((yield* onDisk(rowOf(kind)))?.["run_count"], 1);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("back from an earlier Yunoo that ran it, a task sends nothing of its own cut run", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, cutPower, onDisk } = yield* machine([KINDS.interval]);
    const cut = yield* Deferred.make<void>();
    yield* boot(Deferred.await(cut).pipe(Effect.andThen(cutPower)), {
      atSend: () => Deferred.succeed(cut, undefined).pipe(Effect.andThen(Effect.never)),
    });
    // That one lets go of the run it finds cut, sends at the next time, and notes it.
    const [ranAt, next] = [later(3_600), later(7_200)];
    yield* onDisk(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO test_sent VALUES ('by-the-earlier', 'thread:its', 'Fais le rapport')`;
        yield* oldChange("interval", {
          last_run_at: ranAt,
          last_run_status: "succeeded",
          next_run_at: next,
          thread_id: "thread:its",
          run_count: 2,
        });
      }),
    );
    yield* at(later(3_660));
    yield* boot(
      until(DateTime.now, (now) => DateTime.formatIso(now) > later(7_100)).pipe(
        Effect.andThen(sentNow),
        Effect.tap((sent) => Effect.sync(() => assert.lengthOf(sent, 1))),
        Effect.andThen(until(sentNow, (sent) => sent.length === 2)),
      ),
    );
    const [, own] = yield* onDisk(sentNow);
    assert.strictEqual(own?.thread, "thread:its");
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** Gives the automation of a task `step` after its prompt, as its owner does in the tab. */
const addStep = Effect.fnUntraced(function* (
  taskId: string,
  step: AutomationGraph["steps"][number],
) {
  const automations = yield* Automations.Automations;
  const id = yield* automationOf(taskId);
  const { draft, publishedVersion } = yield* automations.get({ id });
  const saved = yield* automations.updateDraft({
    id,
    revision: draft.revision,
    graph: {
      ...draft.graph,
      steps: [...draft.graph.steps, step],
      links: [...draft.graph.links, { from: "prompt", to: step.id }],
    },
  });
  yield* automations.publish({ id, baseVersion: publishedVersion, revision: saved.draft.revision });
});
const automationOf = (taskId: string) =>
  Effect.flatMap(Automations.Automations, ({ tasks }) => tasks.get(taskId)).pipe(
    Effect.map((task) => task!.automationId),
  );
const wait = {
  id: "rest",
  title: "",
  type: "wait",
  duration: { amount: 5, unit: "minutes" },
} as const;

it.effect("a run still at work holds the next one back, and its wait ends with Labs off", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([{ ...KINDS.interval, schedule_json: EVERY_MINUTE }]);
    const other = yield* boot(
      Effect.gen(function* () {
        // Published as the server starts: the engine takes it in all the same.
        yield* addStep("interval", wait);
        const automations = yield* Automations.Automations;
        const runs = yield* AutomationRuns.AutomationRuns;
        const { id } = yield* automations.create({
          name: "Pause",
          graph: {
            trigger: { type: "manual" },
            steps: [wait],
            links: [{ from: "trigger", to: "rest" }],
          },
        });
        yield* automations.publish({ id, baseVersion: null, revision: 0 });
        yield* runs.setEnabled({ id, enabled: true });
        return yield* runs.runNow(yield* triedRun({ id }), "test");
      }),
      { isLabsOn: true },
    );
    yield* boot(until(DateTime.now, (now) => DateTime.formatIso(now) > later(1_500)));
    const all = yield* onDisk(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql<{ readonly id: string; readonly from: string; readonly to: string | null }>`
          SELECT run_id AS id, started_at AS "from", ended_at AS "to" FROM workflow_runs
          ORDER BY started_at
        `,
      ),
    );
    // Automations are off: only the tasks go on.
    assert.isNull(all.find(({ id }) => id === other.runId)?.to);
    const ofTask = all.filter(({ id }) => id !== other.runId);
    assert.isAtLeast(ofTask.length, 3);
    for (const [index, { from }] of ofTask.slice(1).entries()) {
      assert.isAtMost(Date.parse(ofTask[index]!.to!), Date.parse(from));
    }
    assert.lengthOf(yield* onDisk(sentNow), ofTask.length);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("from the tab, a task runs, pauses and goes as it did in the settings", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const over = { ...KINDS.once, enabled: 0, next_run_at: null };
    const { boot, onDisk } = yield* machine([
      { ...KINDS.interval, next_run_at: later(3_600) },
      over,
      KINDS.webhook,
    ]);
    yield* boot(
      Effect.gen(function* () {
        const runs = yield* AutomationRuns.AutomationRuns;
        const run = Effect.fnUntraced(function* (taskId: string) {
          return yield* runs.runNow(yield* triedRun({ id: yield* automationOf(taskId) }), "test");
        });
        yield* run("interval");
        yield* until(rowOf("interval"), (row) => row?.["last_run_status"] === "succeeded");
        const [sent] = yield* sentNow;
        assert.match(sent!.command, /^scheduled-task:interval:\d+:manual$/);
        assert.strictEqual((yield* rowOf("interval"))?.["run_count"], 1);
        assert.strictEqual(
          (yield* Effect.flip(run("webhook"))).message,
          "Webhook tasks run when their URL receives a request.",
        );

        const id = yield* automationOf("interval");
        yield* runs.setEnabled({ id, enabled: false });
        const paused = yield* rowOf("interval");
        assert.deepStrictEqual([paused?.["enabled"], paused?.["next_run_at"]], [0, null]);
        yield* runs.setEnabled({ id, enabled: true });
        const resumed = yield* rowOf("interval");
        assert.strictEqual(resumed?.["enabled"], 1);
        assert.isAbove(
          Date.parse(String(resumed?.["next_run_at"])),
          DateTime.toEpochMillis(yield* DateTime.now),
        );
        // Its time is over: turned on, it would never start.
        const refused = yield* Effect.flip(
          runs.setEnabled({ id: yield* automationOf("once"), enabled: true }),
        );
        assert.deepStrictEqual(
          refused._tag === "AutomationGraphError" && refused.problems.map(({ code }) => code),
          ["taskRefused"],
        );
        yield* runs.delete({ id });
      }),
      { isLabsOn: true },
    );
    assert.isUndefined(yield* onDisk(rowOf("interval")));
    // Nothing brings it back at the next start.
    yield* boot(until(DateTime.now, (now) => DateTime.formatIso(now) > later(7_200)));
    assert.isUndefined(yield* onDisk(rowOf("interval")));
    assert.lengthOf(yield* onDisk(sentNow), 1);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);
