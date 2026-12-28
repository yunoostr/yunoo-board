import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type AutomationGraph,
  type AutomationPublishLoss,
  type AutomationStep,
  BotId,
  ScheduledTaskId,
  type ScheduledTaskUpsertInput,
  ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import * as AutomationRuns from "../automations/AutomationRuns.ts";
import * as Automations from "../automations/Automations.ts";
import { OLD_TASK, type OldTask, oldChange, oldRows } from "../automations/testing/oldTasks.ts";
import * as Bots from "../bots/Bots.ts";
import { triedRun } from "../automations/testing/launch.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";
import { type AtSend, taskMachine, until } from "./testing/taskMachine.ts";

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

/** What was sent for the task `id`. */
const to = (sent: ReadonlyArray<Sent>, id: string) =>
  sent.filter(({ command }) => command.includes(`:${id}:`));

/** Takes each command once, and answers a repeat with what the first one did. */
const layerThreads = (atSend: AtSend) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        CREATE TABLE IF NOT EXISTS test_sent (command TEXT PRIMARY KEY, thread TEXT, text TEXT)
      `;
      const take = Effect.fnUntraced(function* (command: string, thread: string, text: string) {
        yield* atSend("before");
        yield* sql`
          INSERT INTO test_sent (command, thread, text) VALUES (${command}, ${thread}, ${text})
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie);
        yield* atSend("after");
      });
      return Layer.mergeAll(
        Layer.mock(Bots.Bots)({
          get: () =>
            Effect.succeed({ name: "Hugo", effort: null, permissions: "full-access" } as never),
        }),
        Layer.mock(ThreadLaunchService.ThreadLaunchService)({
          isNonGitProject: () => Effect.succeed(false),
          launch: (input) => {
            const threadId = ThreadId.make(`thread-of:${input.commandId}`);
            const { text } = input.initialMessage!;
            const as = input.botId === undefined ? "" : `${input.botId}, ${input.runtimeMode}: `;
            return Effect.as(take(input.commandId!, threadId, `${as}${text}`), {
              threadId,
              resumed: false,
            } as never);
          },
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          sendToThread: ({ commandId, text, threadId }) =>
            Effect.as(take(commandId, threadId, text), {} as never),
          getThreadShell: () =>
            Effect.succeed({
              projectId: OLD_TASK.project_id,
              deletedAt: null,
              archivedAt: null,
            } as never),
          getThreadRecords: () =>
            Effect.succeed({ runs: [], providerThreads: [], messages: [] } as never),
          getProjectThreadRecords: () => Effect.succeed({ runs: [] } as never),
        }),
      );
    }),
  );

const machine = (tasks: ReadonlyArray<OldTask>) => taskMachine(tasks, layerThreads);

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
/** A bot's own: each run is a task of that bot, no broader than the task was saved with. */
const OF_BOT = {
  ...OLD_TASK,
  task_id: "of-bot",
  bot_id: "hugo",
  created_by: "agent",
  creation_source: "mcp",
  runtime_mode: "auto-accept-edits",
  thread_mode: "new_thread",
  next_run_at: later(-20),
} satisfies OldTask;
type Kind = keyof typeof KINDS;
const kinds = Object.keys(KINDS) as ReadonlyArray<Kind>;

const call = (deliveryId: string, ref = "main", group?: string) =>
  Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (tasks) =>
    tasks.triggerWebhook({
      hookId: "webhook",
      token: TOKEN,
      method: "POST",
      query: "",
      headers: { "content-type": "application/json", "x-github-delivery": deliveryId },
      path: "/",
      body: new TextEncoder().encode(JSON.stringify({ ref, group })),
      bodyText: JSON.stringify({ ref, group }),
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
    const { boot, onDisk } = yield* machine([
      ...Object.values(KINDS).slice(1),
      everyMinute,
      OF_BOT,
    ]);
    yield* boot(
      Effect.gen(function* () {
        yield* call("call-1");
        // Each of them, however often the interval came round meanwhile: here the clock runs fast.
        yield* until(sentNow, (sent) =>
          ["interval", "fixed", "once", "webhook", "of-bot"].every((id) => to(sent, id).length > 0),
        );
        // A minute later, the interval goes on in the thread it opened.
        yield* until(sentNow, (sent) => to(sent, "interval").length > 1);
      }),
    );
    const sent = yield* onDisk(sentNow);
    const of = (id: string) => to(sent, id);
    const [first, second] = of("interval");
    assert.strictEqual(first?.thread, `thread-of:${first?.command}`);
    assert.strictEqual(second?.thread, first?.thread);
    assert.deepStrictEqual(
      of("fixed").map(({ thread }) => thread),
      ["thread:kept"],
    );
    assert.lengthOf(of("once"), 1);
    assert.deepStrictEqual(
      of("of-bot").map(({ text }) => text),
      ["hugo, auto-accept-edits: Fais le rapport"],
    );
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

/** Gives the automation of a task `step`, after its prompt or before, as its owner does in the tab. */
const addStep = Effect.fnUntraced(function* (
  taskId: string,
  step: AutomationGraph["steps"][number],
  where: "after" | "before" = "after",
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
      links:
        where === "after"
          ? [...draft.graph.links, { from: "prompt", to: step.id }]
          : [
              { from: "trigger", to: step.id },
              { from: step.id, to: "prompt" },
            ],
    },
  });
  yield* automations.publish({
    id,
    baseVersion: publishedVersion,
    revision: saved.draft?.revision ?? -1,
  });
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
    yield* boot(until(sentNow, (sent) => sent.length >= 4));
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
    for (const [index, { from }] of ofTask.slice(1).entries()) {
      assert.isAtMost(Date.parse(ofTask[index]!.to!), Date.parse(from));
    }
    // The last one may have been stopped before it sent.
    assert.include([0, 1], ofTask.length - (yield* onDisk(sentNow)).length);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a time missed while Yunoo was off is told apart from how the last run went", () =>
  Effect.gen(function* () {
    for (const failure of [null, "Out of credit"]) {
      yield* at(NOON);
      const { boot } = yield* machine([KINDS.fixed]);
      const listed = Effect.gen(function* () {
        const id = yield* automationOf("fixed");
        const { automations } = yield* (yield* Automations.Automations).list;
        return automations.find((each) => each.id === id);
      });
      const inSettings = Effect.gen(function* () {
        const { tasks } = yield* (yield* ScheduledTaskService.ScheduledTaskService).list();
        return [tasks[0]?.lastRunStatus, tasks[0]?.lastRunError];
      });
      const isLabsOn = true;
      const ran = yield* boot(
        Effect.gen(function* () {
          yield* until(listed, (found) => found?.lastRun?.status === "completed");
          yield* until(rowOf("fixed"), (row) => row?.["last_run_status"] === "succeeded");
          if (failure !== null) {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`
              UPDATE automation_tasks SET last_run_status = 'failed', last_run_error = ${failure}
            `;
          }
          const found = yield* listed;
          assert.strictEqual(found?.lastRun?.status, failure === null ? "completed" : "unfinished");
          assert.notProperty(found, "missedWhileOff");
          return found?.lastRun;
        }),
        { isLabsOn },
      );
      // Off at noon the next day, and the day after: it comes back half an hour late.
      for (const day of [1, 2]) {
        yield* at(later(day * 86_400 + 1_800));
        yield* boot(
          Effect.gen(function* () {
            const next = later((day + 1) * 86_400);
            yield* until(rowOf("fixed"), (row) => row?.["next_run_at"] === next);
            const missed = yield* listed;
            assert.deepStrictEqual(missed?.lastRun, ran);
            assert.isTrue(missed?.missedWhileOff);
            // A run that stopped on a step comes first: someone has to act on it.
            const sql = yield* SqlClient.SqlClient;
            yield* sql`UPDATE workflow_runs SET status = 'stopped' WHERE run_id = ${ran!.runId!}`;
            const stopped = yield* listed;
            assert.strictEqual(stopped?.lastRun?.status, "stopped");
            assert.notProperty(stopped, "missedWhileOff");
            yield* sql`UPDATE workflow_runs SET status = 'completed' WHERE run_id = ${ran!.runId!}`;
            const [status, error] = yield* inSettings;
            assert.strictEqual(status, "failed");
            assert.match(String(error), /^Missed a scheduled run/);
            const service = yield* ScheduledTaskService.ScheduledTaskService;
            assert.isTrue((yield* service.list()).tasks[0]?.missedWhileOff);
          }),
          { isLabsOn },
        );
      }
      // Its next run ends it.
      yield* at(later(3 * 86_400));
      yield* boot(
        Effect.gen(function* () {
          const found = yield* until(
            listed,
            ({ lastRun } = {} as never) =>
              lastRun?.status === "completed" && lastRun.startedAt >= later(3 * 86_400),
          );
          assert.notProperty(found, "missedWhileOff");
          assert.deepStrictEqual(yield* inSettings, ["succeeded", null]);
        }),
        { isLabsOn },
      );
    }
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each(["paused", "resumed", "published"] as const)(
  "a missed time is past once the task is %s from the tab",
  (change) =>
    Effect.gen(function* () {
      yield* at(later(1_800));
      const { boot } = yield* machine([{ ...KINDS.fixed, last_run_status: "succeeded" }]);
      yield* boot(
        Effect.gen(function* () {
          const shown = Effect.gen(function* () {
            const service = yield* ScheduledTaskService.ScheduledTaskService;
            const [task] = (yield* service.list()).tasks;
            const { automations } = yield* (yield* Automations.Automations).list;
            assert.strictEqual(automations[0]?.task, task?.id);
            return {
              tab: automations[0]?.missedWhileOff === true,
              settings: task?.missedWhileOff === true,
              status: task?.lastRunStatus,
              error: task?.lastRunError,
            };
          });
          const past = { tab: false, settings: false, status: "succeeded", error: null } as const;
          yield* until(shown, ({ settings, tab }) => settings && tab);
          yield* TestClock.adjust("1 minute");
          const runs = yield* AutomationRuns.AutomationRuns;
          const id = yield* automationOf("fixed");
          if (change === "published") yield* addStep("fixed", wait);
          else yield* runs.setEnabled({ id, enabled: false });
          assert.deepStrictEqual(yield* shown, past);
          if (change !== "resumed") return;
          const sql = yield* SqlClient.SqlClient;
          // As if it had missed another one since.
          yield* TestClock.adjust("1 minute");
          yield* sql`
            UPDATE automation_events
            SET last_at = ${DateTime.formatIso(yield* DateTime.now)} WHERE kind = 'missed'
          `;
          assert.isTrue((yield* shown).settings);
          yield* TestClock.adjust("1 minute");
          yield* runs.setEnabled({ id, enabled: true });
          assert.deepStrictEqual(yield* shown, past);
        }),
        { isLabsOn: true },
      );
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
        const lastRunNow = Effect.map(
          (yield* Automations.Automations).list,
          ({ automations }) => automations.find((each) => each.id === id)?.lastRun,
        );
        // Its run is over once the prompt is sent, and no step of it failed when the agent does.
        const done = yield* until(lastRunNow, (run) => run?.status === "completed");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          UPDATE automation_tasks SET last_run_status = 'failed', last_run_error = 'Out of credit'
          WHERE automation_id = ${id}
        `;
        // Told at the task's time, which is written a moment before its run's.
        const startedAt = String((yield* rowOf("interval"))?.["last_run_at"]);
        const unfinished = { ...done!, startedAt, status: "unfinished", detail: "Out of credit" };
        assert.deepStrictEqual(yield* lastRunNow, unfinished);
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
          refused._tag === "AutomationGraphError" &&
            refused.problems.map(({ code, detail }) => [code, detail]),
          [["taskRefused", "past"]],
        );
        yield* runs.delete({ id });
      }),
      { isLabsOn: true },
    );
    assert.isUndefined(yield* onDisk(rowOf("interval")));
    // Nothing brings it back at the next start.
    yield* at(later(7_200));
    yield* boot(until(DateTime.now, (now) => DateTime.formatIso(now) > later(7_260)));
    assert.isUndefined(yield* onDisk(rowOf("interval")));
    assert.lengthOf(yield* onDisk(sentNow), 1);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const callsNow = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    waiting: yield* sql<{ readonly state: string; readonly task: string }>`
      SELECT state, task_json AS task FROM scheduled_task_webhook_pending ORDER BY due_at, rowid
    `,
    log: yield* sql<{ readonly outcome: string; readonly error: string | null }>`
      SELECT outcome, error FROM scheduled_task_webhook_deliveries ORDER BY received_at, rowid
    `,
  };
});
/** All that was accepted was sent, once, in the order it came, and nothing of it is kept. */
const assertSentInOrder = Effect.fnUntraced(function* (
  { onDisk }: Effect.Success<ReturnType<typeof machine>>,
  refs: Array<string>,
) {
  const sent = yield* onDisk(sentNow);
  assert.deepStrictEqual(
    sent.map(({ text }) => />(\w+)<\/webhook-data/.exec(text)?.[1]),
    refs,
  );
  const { log, waiting } = yield* onDisk(callsNow);
  assert.deepStrictEqual(waiting, []);
  assert.deepStrictEqual(
    log,
    refs.map(() => ({ outcome: "accepted", error: null })),
  );
  assert.strictEqual((yield* onDisk(rowOf("webhook")))?.["run_count"], refs.length);
});
const isAllSent = until(callsNow, ({ waiting }) => waiting.length === 0);
/** Of its calls, one with no group goes at once, as the first of the test does. */
const COALESCED = {
  ...KINDS.webhook,
  schedule_json: JSON.stringify({
    type: "webhook",
    signature: null,
    dedupe: { coalesceKey: "{{body.group}}", coalesceWindowSeconds: 10 },
  }),
};

it.effect.each([
  { kind: "a call", task: KINDS.webhook },
  { kind: "a coalesced call", task: COALESCED },
])("$kind that comes as one a power cut stopped goes on waits for its turn", ({ task }) =>
  Effect.gen(function* () {
    yield* at(NOON);
    const computer = yield* machine([task]);
    const cut = yield* Deferred.make<void>();
    yield* computer.boot(
      call("call-1", "one").pipe(
        Effect.andThen(Deferred.await(cut)),
        Effect.andThen(computer.cutPower),
      ),
      {
        atSend: () => Deferred.succeed(cut, undefined).pipe(Effect.andThen(Effect.never)),
      },
    );
    const sending = yield* Deferred.make<void>();
    const called = yield* Deferred.make<void>();
    yield* computer.boot(
      Effect.gen(function* () {
        yield* call("call-2", "two", "a");
        yield* Deferred.await(sending);
        yield* call("call-3", "three", "b");
        // Long enough for their own time to come, grouped or not.
        yield* Effect.sleep("1 minute");
        yield* Deferred.succeed(called, undefined);
        yield* isAllSent;
      }),
      {
        atSend: () =>
          Deferred.succeed(sending, undefined).pipe(Effect.andThen(Deferred.await(called))),
      },
    );
    yield* assertSentInOrder(computer, ["one", "two", "three"]);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a call that waits behind another's step is sent after a power cut, once", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const computer = yield* machine([KINDS.webhook]);
    yield* computer.boot(
      Effect.gen(function* () {
        yield* addStep("webhook", wait, "before");
        yield* call("call-1", "one");
        yield* call("call-2", "two");
        yield* until(callsNow, ({ waiting }) => waiting[0]?.state === "running");
        yield* computer.cutPower;
      }),
      { isLabsOn: true },
    );
    const { waiting } = yield* computer.onDisk(callsNow);
    assert.deepStrictEqual(
      waiting.map(({ state }) => state),
      ["running", "dispatching"],
    );
    // Kept with its data, never with the address it came by.
    assert.notInclude(waiting[1]!.task, TOKEN);
    yield* computer.boot(isAllSent);
    yield* assertSentInOrder(computer, ["one", "two"]);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a power cut right after a call was accepted sends it once", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const computer = yield* machine([KINDS.webhook]);
    yield* computer.boot(
      Effect.gen(function* () {
        const answer = yield* call("call-1", "one");
        assert.strictEqual(answer._tag === "accepted" && answer.outcome, "accepted");
        yield* computer.cutPower;
      }),
      { atSend: () => Effect.never },
    );
    assert.lengthOf(yield* computer.onDisk(sentNow), 0);
    assert.strictEqual((yield* computer.onDisk(callsNow)).waiting[0]?.state, "dispatching");
    yield* computer.boot(isAllSent);
    yield* assertSentInOrder(computer, ["one"]);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("calls that come while the engine is away are sent once it is back", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const computer = yield* machine([KINDS.webhook]);
    let refused = 0;
    yield* computer.boot(
      Effect.gen(function* () {
        yield* call("call-1", "one");
        yield* call("call-2", "two");
        yield* until(rowOf("webhook"), (row) => row?.["last_run_status"] === "failed");
        assert.deepStrictEqual(
          (yield* callsNow).waiting.map(({ state }) => state),
          ["dispatching", "dispatching"],
        );
        yield* isAllSent;
      }),
      { isEngineAway: () => refused++ < 2 },
    );
    yield* assertSentInOrder(computer, ["one", "two"]);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** Waits for the owner at once: no account to read it with is connected. */
const failing = {
  id: "read",
  title: "",
  type: "issue",
  action: "read",
  project: OLD_TASK.project_id,
  issue: [{ type: "text", text: "https://github.com/yunoostr/none/issues/1" }],
} as const;
const pausedRuns = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql`SELECT run_id FROM workflow_runs WHERE status = 'paused' AND ended_at IS NULL`,
);

it.effect("a step that fails before the prompt is told, and the next time still comes", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([
      { ...KINDS.interval, next_run_at: later(60), schedule_json: EVERY_MINUTE },
    ]);
    yield* boot(
      Effect.gen(function* () {
        yield* addStep("interval", failing, "before");
        const failed = yield* until(rowOf("interval"), (row) => row?.["run_count"] === 1);
        assert.strictEqual(failed?.["last_run_status"], "failed");
        assert.match(String(failed?.["last_run_error"]), /GitHub is not connected/);
        yield* until(rowOf("interval"), (row) => row?.["run_count"] === 2);
      }),
      { isLabsOn: true },
    );
    // Each stays there for its owner to make it go on.
    assert.lengthOf(yield* onDisk(pausedRuns), 2);
    assert.lengthOf(yield* onDisk(sentNow), 0);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a call whose run stops on a step before the prompt lets the next one go", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([KINDS.webhook]);
    yield* boot(
      Effect.gen(function* () {
        yield* addStep("webhook", failing, "before");
        yield* call("call-1", "one");
        yield* call("call-2", "two");
        yield* isAllSent;
      }),
      { isLabsOn: true },
    );
    const { log } = yield* onDisk(callsNow);
    assert.deepStrictEqual(
      log.map(({ outcome }) => outcome),
      ["dispatch_failed", "dispatch_failed"],
    );
    assert.match(log[0]!.error!, /paused/);
    assert.lengthOf(yield* onDisk(pausedRuns), 2);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a call is done with and told as paused at once, so no cut comes in between", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([KINDS.webhook]);
    yield* boot(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* addStep("webhook", failing, "before");
        // Checked as a transaction ends: one that is done with its call has told of it too.
        yield* sql`CREATE TABLE told (id TEXT PRIMARY KEY)`;
        yield* sql`
          CREATE TABLE done (id TEXT REFERENCES told (id) DEFERRABLE INITIALLY DEFERRED)
        `;
        yield* sql`
          CREATE TRIGGER tells AFTER UPDATE ON scheduled_task_webhook_deliveries
          WHEN NEW.outcome = 'dispatch_failed' BEGIN INSERT INTO told VALUES (NEW.delivery_id); END
        `;
        yield* sql`
          CREATE TRIGGER does AFTER UPDATE ON scheduled_task_webhook_pending
          WHEN NEW.state = 'completed' BEGIN INSERT INTO done VALUES (NEW.delivery_id); END
        `;
        yield* call("call-1", "one");
        yield* isAllSent;
        assert.lengthOf(yield* sql`SELECT id FROM done`, 1);
      }),
      { isLabsOn: true },
    );
    const { log } = yield* onDisk(callsNow);
    assert.match(log[0]!.error!, /paused before it sent/);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect.each([
  { part: "the end of its call", table: "pending", when: "NEW.state = 'completed'" },
  { part: "why it stopped", table: "deliveries", when: "NEW.error LIKE '%paused before%'" },
])("a pause written without $part is written again, and starts nothing twice", ({ table, when }) =>
  Effect.gen(function* () {
    yield* at(NOON);
    const once = {
      ...KINDS.webhook,
      schedule_json: JSON.stringify({
        type: "webhook",
        signature: null,
        dedupe: { replayKey: "{{body.ref}}" },
      }),
    };
    const { boot, onDisk } = yield* machine([once]);
    yield* boot(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* addStep("webhook", failing, "before");
        yield* sql`
          CREATE TRIGGER full BEFORE UPDATE ON scheduled_task_webhook_${sql.literal(table)}
          WHEN ${sql.literal(when)} BEGIN SELECT RAISE(ABORT, 'The disk is full'); END
        `;
        yield* call("call-1", "one");
        yield* until(callsNow, ({ log }) => log[0]?.outcome === "dispatch_failed");
        // The same call again, while its run waits for its owner.
        const again = yield* call("call-2", "one");
        assert.deepInclude(again, { _tag: "accepted", outcome: "duplicate" });
        yield* sql`DROP TRIGGER full`;
        yield* isAllSent;
      }),
      { isLabsOn: true },
    );
    assert.lengthOf(yield* onDisk(pausedRuns), 1);
    const { log } = yield* onDisk(callsNow);
    assert.deepInclude(log[0], { outcome: "dispatch_failed" });
    assert.match(log[0]!.error!, /paused before it sent/);
    assert.strictEqual((yield* onDisk(rowOf("webhook")))?.["run_count"], 1);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

type PromptStep = Extract<AutomationStep, { readonly type: "prompt" }>;
/** Publishes the automation of a task with other settings, as its owner does in the tab. */
const editTask = Effect.fnUntraced(function* (
  taskId: string,
  settings: {
    readonly schedule?: Schema.Json;
    readonly prompt?: Pick<PromptStep, "project" | "prompt" | "runtimeMode" | "threadMode">;
  },
  agreed?: AutomationPublishLoss,
) {
  const automations = yield* Automations.Automations;
  const id = yield* automationOf(taskId);
  const { draft, publishedVersion } = yield* automations.get({ id });
  const { steps, trigger } = draft.graph;
  const saved = yield* automations.updateDraft({
    id,
    revision: draft.revision,
    graph: {
      ...draft.graph,
      trigger:
        settings.schedule === undefined || trigger?.type !== "scheduledTask"
          ? trigger
          : { ...trigger, schedule: settings.schedule },
      steps: steps.map((step) => (step.type === "prompt" ? { ...step, ...settings.prompt } : step)),
    },
  });
  const runs = yield* AutomationRuns.AutomationRuns;
  return yield* runs.publish(
    {
      id,
      baseVersion: publishedVersion,
      revision: saved.draft?.revision ?? -1,
      ...(agreed === undefined ? {} : { agreed }),
    },
    true,
  );
});
const NO_LOSS: AutomationPublishLoss = { starts: 0, deletesAddress: false, isMoreUnread: false };
const refusedFor = (...edit: Parameters<typeof editTask>) =>
  editTask(...edit).pipe(
    Effect.flip,
    Effect.map((error) =>
      error._tag === "AutomationGraphError"
        ? error.problems.map(({ code, detail, step }) => [code, step, detail])
        : error._tag,
    ),
  );

it.effect.each([
  { edit: "the prompt", prompt: { prompt: "Autre chose" }, thread: "thread:kept" },
  { edit: "the project", prompt: { project: "project-2" }, thread: null },
  { edit: "a new thread each time", prompt: { threadMode: "new_thread" }, thread: null },
])("published from the tab with $edit changed, a task goes to the right thread", (tried) =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot } = yield* machine([
      { ...KINDS.interval, thread_id: "thread:kept", next_run_at: later(3_600) },
    ]);
    yield* boot(
      Effect.gen(function* () {
        yield* editTask("interval", { prompt: tried.prompt });
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const [task] = (yield* service.list()).tasks;
        assert.strictEqual(task?.threadId, tried.thread);
        const copy = yield* rowOf("interval");
        assert.strictEqual(copy?.["thread_id"], tried.thread);
        // None of them is another time: it still starts when it was to.
        assert.strictEqual(copy?.["next_run_at"], later(3_600));
      }),
      { isLabsOn: true },
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a task that could not start is refused when it is published, and stays as it was", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([
      { ...KINDS.interval, next_run_at: later(3_600) },
      { ...KINDS.fixed, enabled: 0, next_run_at: null },
      KINDS.webhook,
    ]);
    const before = yield* onDisk(rowOf("interval"));
    const signature = { header: "x-signature", encoding: "hex", prefix: "" } as const;
    yield* boot(
      Effect.gen(function* () {
        const over = { type: "once", runAt: later(-60) } as const;
        const past = [["taskRefused", "trigger", "past"]];
        assert.deepStrictEqual(yield* refusedFor("interval", { schedule: over }), past);
        assert.deepStrictEqual(yield* refusedFor("fixed", { schedule: over }), past);
        const tooOften = { type: "interval", everyMs: 1_000 } as const;
        assert.deepStrictEqual(yield* refusedFor("interval", { schedule: tooOften }), [
          ["taskRefused", "trigger", "tooOften"],
        ]);
        const address = [["taskRefused", "trigger", "address"]];
        assert.deepStrictEqual(
          yield* refusedFor("interval", { schedule: { type: "webhook", signature: null } }),
          address,
        );
        // It has an address, and no key to check a signature with.
        assert.deepStrictEqual(
          yield* refusedFor("webhook", { schedule: { type: "webhook", signature } }),
          address,
        );
        yield* editTask("fixed", { schedule: { type: "once", runAt: later(7_200) } });
      }),
      { isLabsOn: true },
    );
    assert.deepStrictEqual(yield* onDisk(rowOf("interval")), before);
    const moved = yield* onDisk(rowOf("fixed"));
    assert.deepStrictEqual([moved?.["enabled"], moved?.["next_run_at"]], [0, null]);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("published, a task has no broader access than the organization allows", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot } = yield* machine([
      { ...KINDS.interval, runtime_mode: "auto-accept-edits", next_run_at: later(3_600) },
      { ...KINDS.fixed, runtime_mode: "auto-accept-edits", next_run_at: later(3_600) },
    ]);
    const full = { runtimeMode: "full-access" };
    yield* boot(
      Effect.gen(function* () {
        const access = [["taskRefused", "prompt", "access"]];
        assert.deepStrictEqual(yield* refusedFor("interval", { prompt: full }), access);
        // The thread it goes on in has its own, until it leaves it.
        yield* editTask("fixed", { prompt: full });
        assert.deepStrictEqual(
          yield* refusedFor("fixed", { prompt: { ...full, threadMode: "new_thread" } }),
          access,
        );
      }),
      {
        isLabsOn: true,
        policy: {
          schemaVersion: 1,
          organization: "Example Corp",
          limits: { maxRuntimeMode: "auto-accept-edits" },
        },
      },
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

const settingsForm = Effect.fnUntraced(function* (id: string) {
  const service = yield* ScheduledTaskService.ScheduledTaskService;
  const task = (yield* service.list()).tasks.find((listed) => listed.id === id)!;
  // What a form sends back: all that it shows, as it was when it was opened.
  return { ...task, basedOn: task.settingsStamp!, requireExisting: true };
});
const saveForm = (form: ScheduledTaskUpsertInput) =>
  Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (service) => service.upsert(form));
/** One change made on another screen, to a task whose form is open. */
const elsewhere = (change: Partial<ScheduledTaskUpsertInput>) =>
  Effect.flatMap(settingsForm("interval"), (form) => saveForm({ ...form, ...change }));

it.effect.each([
  {
    changed: "its access, in the tab",
    change: editTask("interval", { prompt: { runtimeMode: "approval-required" } }),
  },
  { changed: "its prompt", change: elsewhere({ prompt: "Autre chose" }) },
  {
    changed: "its name, in the tab",
    change: Effect.gen(function* () {
      const automations = yield* Automations.Automations;
      const id = yield* automationOf("interval");
      const { draft } = yield* automations.get({ id });
      yield* automations.updateDraft({ id, revision: draft.revision, name: "Autre nom" });
    }),
  },
  { changed: "its bot", change: elsewhere({ botId: BotId.make("hugo") }) },
  { changed: "its thread", change: elsewhere({ threadId: ThreadId.make("thread:other") }) },
  { changed: "its thread, left", change: elsewhere({ threadId: null, unbindThread: true }) },
  {
    changed: "its pause",
    change: Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (service) =>
      service.setEnabled({ id: ScheduledTaskId.make("interval"), enabled: false }),
    ),
  },
])("a form opened before $changed was changed is refused, and writes nothing", ({ change }) =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot } = yield* machine([
      { ...KINDS.interval, thread_id: "thread:kept", next_run_at: later(3_600) },
    ]);
    yield* boot(
      Effect.gen(function* () {
        const form = yield* settingsForm("interval");
        yield* change;
        const before = yield* rowOf("interval");
        const refused = yield* Effect.flip(saveForm({ ...form, title: "Tapé" }));
        assert.strictEqual(refused.reason, "changed");
        assert.deepStrictEqual(yield* rowOf("interval"), before);
        // Opened again, it starts from what is there.
        const { task } = yield* saveForm({ ...(yield* settingsForm("interval")), title: "Tapé" });
        assert.strictEqual(task.title, "Tapé");
        assert.strictEqual(task.runtimeMode, before?.["runtime_mode"]);
        // A client that tells nothing of what it started from saves as it always did.
        const { basedOn: _, ...older } = form;
        const { task: saved } = yield* saveForm(older);
        assert.deepStrictEqual(
          [saved.title, saved.prompt, saved.runtimeMode, saved.enabled],
          [form.title, form.prompt, form.runtimeMode, form.enabled],
        );
      }),
      { isLabsOn: true },
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a form is saved after a run, a new address, and its own save sent twice", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot } = yield* machine([
      { ...KINDS.interval, next_run_at: later(3_600) },
      { ...KINDS.webhook, thread_mode: "new_thread", thread_id: null },
    ]);
    yield* boot(
      Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const opened = yield* settingsForm("interval");
        assert.isNull(opened.threadId);
        // Its first run starts the thread that the next ones go on in.
        yield* service.runNow({ id: opened.id });
        yield* until(rowOf("interval"), (row) => row?.["last_run_status"] === "succeeded");
        const bound = (yield* rowOf("interval"))?.["thread_id"];
        assert.isString(bound);
        const typed = { ...opened, prompt: "Tapé" };
        const { task } = yield* saveForm(typed);
        assert.deepStrictEqual([task.prompt, task.threadId], ["Tapé", bound]);
        // Its answer was lost: it is sent again as it was.
        assert.strictEqual((yield* saveForm(typed)).task.prompt, "Tapé");

        const called = yield* settingsForm("webhook");
        yield* service.rotateWebhookToken({ id: called.id });
        const token = (yield* rowOf("webhook"))?.["webhook_token"];
        assert.notStrictEqual(token, TOKEN);
        yield* saveForm({ ...called, title: "Tapé" });
        assert.strictEqual((yield* rowOf("webhook"))?.["webhook_token"], token);
      }),
      { isLabsOn: true },
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** What the history says was dropped, and how each call is told in the log. */
const droppedNow = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const said = yield* sql<{ readonly count: number }>`
    SELECT json_extract(about_json, '$.count') AS count FROM automation_events
    WHERE json_extract(about_json, '$.code') = 'droppedByPublishing' ORDER BY event_id
  `;
  const { log, waiting } = yield* callsNow;
  return {
    said: said.map(({ count }) => count),
    log: log.map(({ outcome }) => outcome),
    pending: waiting.length,
  };
});
/** Long enough for all a test does before its calls go. */
const WAITS = {
  ...KINDS.webhook,
  schedule_json: JSON.stringify({
    type: "webhook",
    signature: null,
    dedupe: { coalesceKey: "{{body.group}}", coalesceWindowSeconds: 120 },
  }),
};
const HOURLY = { type: "interval", everyMs: 3_600_000 } as const;
/** Calls start it again, at a new address, as its owner sets it in the settings. */
const callsAgain = Effect.gen(function* () {
  yield* saveForm({
    ...(yield* settingsForm("webhook")),
    schedule: { type: "webhook", signature: null },
  });
});

it.effect.each(["in the tab", "in the settings"])(
  "calls that wait are told, then never go once something else is to start the task, %s",
  (where) =>
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot, onDisk } = yield* machine([WAITS]);
      yield* boot(
        Effect.gen(function* () {
          const waitingNow = Effect.map(
            Effect.flatMap(Automations.Automations, ({ list }) => list),
            ({ automations }) => automations[0]?.waitingCalls,
          );
          assert.isUndefined(yield* waitingNow);
          yield* call("call-1", "one", "group");
          yield* call("call-2", "two", "other");
          assert.strictEqual(yield* waitingNow, 2);
          const waiting = yield* droppedNow;
          assert.deepInclude(waiting, { said: [], pending: 2 });
          if (where === "in the tab") {
            const refused = yield* Effect.flip(
              editTask("webhook", { schedule: HOURLY }, { ...NO_LOSS, deletesAddress: true }),
            );
            const loss = { starts: 2, deletesAddress: true, isMoreUnread: false };
            assert.deepInclude(refused, { _tag: "AutomationLossError", loss });
            assert.deepStrictEqual(yield* droppedNow, waiting);
            const runs = yield* AutomationRuns.AutomationRuns;
            assert.deepStrictEqual(yield* runs.publishLoss(yield* automationOf("webhook")), loss);
            yield* editTask("webhook", { schedule: HOURLY }, loss);
          } else {
            const form = { ...(yield* settingsForm("webhook")), schedule: HOURLY };
            const refused = yield* Effect.flip(saveForm({ ...form, agreedDroppedCalls: 1 }));
            assert.deepInclude(refused, { reason: "dropsCalls", waitingCalls: 2 });
            assert.deepStrictEqual(yield* droppedNow, waiting);
            yield* saveForm({ ...form, agreedDroppedCalls: 2 });
          }
          assert.isUndefined(yield* waitingNow);
          const dropped = {
            said: [2],
            log: ["dispatch_failed", "dispatch_failed"],
            pending: 0,
          };
          assert.deepStrictEqual(yield* droppedNow, dropped);
          // Back to calls before the time they were to go together.
          yield* callsAgain;
          yield* until(DateTime.now, (now) => DateTime.formatIso(now) > later(240));
          assert.deepStrictEqual(yield* droppedNow, dropped);
        }),
        { isLabsOn: true },
      );
      assert.deepStrictEqual(yield* onDisk(sentNow), []);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("another prompt drops no call that waits, and asks nothing", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([WAITS]);
    yield* boot(
      Effect.gen(function* () {
        yield* call("call-1", "one", "group");
        yield* editTask("webhook", { prompt: { prompt: "Autre chose" } }, NO_LOSS);
        yield* saveForm({
          ...(yield* settingsForm("webhook")),
          prompt: "Encore",
          agreedDroppedCalls: 0,
        });
        assert.deepInclude(yield* droppedNow, { said: [], pending: 1 });
        yield* isAllSent;
      }),
      { isLabsOn: true },
    );
    assert.lengthOf(yield* onDisk(sentNow), 1);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a call taken in hand as it is published goes; the one behind it is dropped", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([KINDS.webhook]);
    const sending = yield* Deferred.make<void>();
    const published = yield* Deferred.make<void>();
    yield* boot(
      Effect.gen(function* () {
        yield* call("call-1", "one");
        yield* Deferred.await(sending);
        yield* call("call-2", "two");
        yield* editTask(
          "webhook",
          { schedule: HOURLY },
          { ...NO_LOSS, starts: 1, deletesAddress: true },
        );
        assert.deepInclude(yield* droppedNow, { said: [1] });
        yield* callsAgain;
        yield* Deferred.succeed(published, undefined);
        yield* isAllSent;
      }),
      {
        isLabsOn: true,
        atSend: (moment) =>
          moment === "before"
            ? Deferred.succeed(sending, undefined).pipe(Effect.andThen(Deferred.await(published)))
            : Effect.void,
      },
    );
    const sent = yield* onDisk(sentNow);
    assert.lengthOf(sent, 1);
    assert.match(sent[0]!.text, /one/);
    assert.deepStrictEqual(yield* onDisk(droppedNow), {
      said: [1],
      log: ["accepted", "dispatch_failed"],
      pending: 0,
    });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

/** Until a call was taken in hand, and the engine did not take it yet. */
const isTakenInHand = until(callsNow, ({ waiting }) => waiting[0]?.state === "running");
/** What publishing says it gives up while a call is in hand: that one is not counted. */
const ONE_IN_HAND = { ...NO_LOSS, deletesAddress: true };

it.effect.each([
  ["goes once the engine is back within its tries", 5],
  ["is dropped, and the history says so, once they are over", 90],
] as const)(
  "a call taken in hand while the engine is away, then published over, %s",
  ([, seconds]) =>
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot, onDisk } = yield* machine([KINDS.webhook]);
      let isAway = true;
      yield* boot(
        Effect.gen(function* () {
          yield* call("call-1", "one");
          yield* isTakenInHand;
          yield* editTask("webhook", { schedule: HOURLY }, ONE_IN_HAND);
          const back = DateTime.add(yield* DateTime.now, { seconds });
          // Calls start it again before anything could look at that one another time.
          if (seconds > 20) {
            yield* until(callsNow, ({ waiting }) => waiting[0]?.state !== "running");
            yield* callsAgain;
          }
          yield* until(DateTime.now, (now) => DateTime.isGreaterThan(now, back));
          isAway = false;
          yield* isAllSent;
          const settled = DateTime.add(yield* DateTime.now, { seconds: 120 });
          yield* until(DateTime.now, (now) => DateTime.isGreaterThan(now, settled));
        }),
        { isLabsOn: true, isEngineAway: () => (isAway ? "lacking" : false) },
      );
      const goes = seconds < 20;
      assert.lengthOf(yield* onDisk(sentNow), goes ? 1 : 0);
      assert.deepStrictEqual(yield* onDisk(droppedNow), {
        said: goes ? [] : [1],
        log: [goes ? "accepted" : "dispatch_failed"],
        pending: 0,
      });
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("a call in hand as the power goes, published over by then, is dropped and said", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, cutPower, onDisk } = yield* machine([KINDS.webhook]);
    yield* boot(
      Effect.gen(function* () {
        yield* call("call-1", "one");
        yield* isTakenInHand;
        yield* editTask("webhook", { schedule: HOURLY }, ONE_IN_HAND);
        yield* cutPower;
      }),
      { isLabsOn: true, isEngineAway: () => "lacking" },
    );
    assert.deepInclude(yield* onDisk(droppedNow), { said: [], pending: 1 });
    yield* boot(
      Effect.gen(function* () {
        yield* until(callsNow, ({ waiting }) => waiting.length === 0);
        yield* callsAgain;
        const settled = DateTime.add(yield* DateTime.now, { seconds: 120 });
        yield* until(DateTime.now, (now) => DateTime.isGreaterThan(now, settled));
      }),
      { isLabsOn: true },
    );
    assert.lengthOf(yield* onDisk(sentNow), 0);
    assert.deepStrictEqual(yield* onDisk(droppedNow), {
      said: [1],
      log: ["dispatch_failed"],
      pending: 0,
    });
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("cut short as it says what it dropped, a new start drops nothing", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([WAITS]);
    yield* boot(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* call("call-1", "one", "group");
        const before = yield* droppedNow;
        yield* sql`
          CREATE TRIGGER full BEFORE INSERT ON automation_events
          BEGIN SELECT RAISE(ABORT, 'The disk is full.'); END
        `;
        const refused = yield* Effect.flip(editTask("webhook", { schedule: HOURLY }));
        assert.strictEqual(refused._tag, "AutomationStorageError");
        yield* Effect.flip(saveForm({ ...(yield* settingsForm("webhook")), schedule: HOURLY }));
        yield* sql`DROP TRIGGER full`;
        assert.deepStrictEqual(yield* droppedNow, before);
        assert.strictEqual((yield* rowOf("webhook"))?.["webhook_token"], TOKEN);
        yield* isAllSent;
      }),
      { isLabsOn: true },
    );
    assert.lengthOf(yield* onDisk(sentNow), 1);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("once calls no longer start a task, its address is gone for good, and its key", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot } = yield* machine([{ ...KINDS.webhook, webhook_secret: "key-of-the-calls" }]);
    const credentials = Effect.map(rowOf("webhook"), (row) => [
      row?.["webhook_token"],
      row?.["webhook_secret"],
    ]);
    yield* boot(
      Effect.gen(function* () {
        // Another prompt is no other start: the address stays.
        yield* editTask("webhook", { prompt: { prompt: "Autre chose" } });
        assert.deepStrictEqual(yield* credentials, [TOKEN, "key-of-the-calls"]);
        yield* editTask("webhook", { schedule: { type: "interval", everyMs: 3_600_000 } });
        assert.deepStrictEqual(yield* credentials, [null, null]);
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const [task] = (yield* service.list()).tasks;
        yield* service.upsert({
          ...task!,
          requireExisting: true,
          schedule: { type: "webhook", signature: null },
        });
        const [token, secret] = yield* credentials;
        assert.isString(token);
        assert.notStrictEqual(token, TOKEN);
        assert.isNull(secret);
      }),
      { isLabsOn: true },
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("published while it runs, a task ends that run and takes the change for the next", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([{ ...KINDS.interval, schedule_json: EVERY_MINUTE }]);
    const sending = yield* Deferred.make<void>();
    const published = yield* Deferred.make<void>();
    yield* boot(
      Effect.gen(function* () {
        yield* Deferred.await(sending);
        yield* editTask("interval", {
          prompt: { prompt: "Autre chose", threadMode: "new_thread" },
        });
        yield* Deferred.succeed(published, undefined);
        yield* until(sentNow, (sent) => sent.length > 1);
        yield* until(rowOf("interval"), (row) => row?.["last_run_status"] === "succeeded");
      }),
      {
        isLabsOn: true,
        atSend: (moment) =>
          moment === "before"
            ? Deferred.succeed(sending, undefined).pipe(Effect.andThen(Deferred.await(published)))
            : Effect.void,
      },
    );
    const [first, second] = yield* onDisk(sentNow);
    assert.deepStrictEqual([first?.text, second?.text], [OLD_TASK.prompt, "Autre chose"]);
    assert.notStrictEqual(second?.thread, first?.thread);
    // The run that was at work when it was published does not bind the task to its thread.
    assert.isNull((yield* onDisk(rowOf("interval")))?.["thread_id"]);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);

it.effect("published while paused with an access the organization refuses, it stays paused", () =>
  Effect.gen(function* () {
    yield* at(NOON);
    const { boot, onDisk } = yield* machine([
      { ...KINDS.interval, enabled: 0, next_run_at: null, runtime_mode: "auto-accept-edits" },
    ]);
    yield* boot(
      Effect.gen(function* () {
        // Paused, it does nothing yet: its owner may still lower it.
        yield* editTask("interval", { prompt: { runtimeMode: "full-access" } });
        const runs = yield* AutomationRuns.AutomationRuns;
        const refused = yield* Effect.flip(
          runs.setEnabled({ id: yield* automationOf("interval"), enabled: true }),
        );
        assert.deepStrictEqual(
          refused._tag === "AutomationGraphError"
            ? refused.problems.map(({ code, detail }) => [code, detail])
            : refused._tag,
          [["taskRefused", "access"]],
        );
      }),
      {
        isLabsOn: true,
        policy: {
          schemaVersion: 1,
          organization: "Example Corp",
          limits: { maxRuntimeMode: "auto-accept-edits" },
        },
      },
    );
    const row = yield* onDisk(rowOf("interval"));
    assert.deepStrictEqual([row?.["enabled"], row?.["next_run_at"]], [0, null]);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);
