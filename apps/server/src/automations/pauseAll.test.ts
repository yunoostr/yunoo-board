import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type AutomationGraph, type AutomationId, BotId, ScheduledTaskId } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { layerThreads, sentNow } from "../scheduledTasks/testing/sentThreads.ts";
import { taskMachine, until } from "../scheduledTasks/testing/taskMachine.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { OLD_TASK, type OldTask } from "./testing/oldTasks.ts";

const NOON = "2026-12-28T12:00:00.000Z";
const later = (seconds: number) =>
  DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(NOON), { seconds }));
const at = (time: string) => TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe(time)));
const passed = (time: string) => until(DateTime.now, (now) => DateTime.formatIso(now) > time);

const EVERY_MINUTE = JSON.stringify({ type: "interval", everyMs: 60_000 });
const TOKEN = "address-of-the-call";
const INTERVAL: OldTask = {
  ...OLD_TASK,
  task_id: "interval",
  schedule_json: EVERY_MINUTE,
  next_run_at: later(30),
};
const PAUSED: OldTask = { ...INTERVAL, task_id: "paused", enabled: 0, next_run_at: null };
const ONCE: OldTask = {
  ...OLD_TASK,
  task_id: "once",
  title: "Une fois",
  schedule_json: JSON.stringify({ type: "once", runAt: later(120) }),
  next_run_at: later(120),
};
const CALLED: OldTask = {
  ...OLD_TASK,
  task_id: "webhook",
  schedule_json: JSON.stringify({ type: "webhook", signature: null }),
  webhook_token: TOKEN,
};

const machine = (tasks: ReadonlyArray<OldTask>) => taskMachine(tasks, layerThreads);
const isLabsOn = true;

/** An automation that is on, with one step. */
const made = Effect.fnUntraced(function* (
  name: string,
  trigger: AutomationGraph["trigger"],
  step: AutomationGraph["steps"][number] = {
    id: "tell",
    title: "",
    type: "notify",
    message: [{ text: "Bonjour" }],
  },
) {
  const automations = yield* Automations.Automations;
  const { id } = yield* automations.create({
    name,
    graph: {
      trigger,
      steps: [step],
      links: [{ from: "trigger", to: step.id }],
      whileRunning: "queue",
    },
  });
  yield* automations.publish({ id, baseVersion: null, revision: 0 });
  yield* (yield* AutomationRuns.AutomationRuns).setEnabled({ id, enabled: true });
  return id;
});

const calling = (id: AutomationId) =>
  Effect.flatMap(AutomationRuns.AutomationRuns, (runs) =>
    runs.startOnCall({
      id,
      read: () =>
        Effect.succeed({ call: {} as never, callKey: null, sameFor: Duration.minutes(1) }),
    }),
  );
const callTask = Effect.flatMap(ScheduledTaskService.ScheduledTaskService, (tasks) =>
  tasks.triggerWebhook({
    hookId: "webhook",
    token: TOKEN,
    method: "POST",
    query: "",
    headers: { "content-type": "application/json" },
    path: "/",
    body: new TextEncoder().encode("{}"),
    bodyText: "{}",
  }),
);

const runsNow = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly workflow: string; readonly status: string }>`
    SELECT workflow, status FROM workflow_runs ORDER BY rowid
  `;
});
/** Each automation by name: whether it is on, and whether it was paused with the others. */
const stateNow = Effect.gen(function* () {
  const { automations } = yield* (yield* Automations.Automations).list;
  return Object.fromEntries(
    automations.map((each) => [
      each.task ?? each.name,
      each.enabled ? "on" : each.pausedTogether === true ? "together" : "paused",
    ]),
  );
});

const scenario = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  test.pipe(Effect.provide(NodeServices.layer), Effect.scoped);

it.effect("pauses all that is on, and turns the same ones on again after a restart", () =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot, onDisk } = yield* machine([INTERVAL, PAUSED, CALLED]);
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* made("Chaque minute", { type: "interval", everyMinutes: 1 });
          const called = yield* made("Sur appel", { type: "webhook" });
          const mine = yield* made("Déjà en pause", { type: "webhook" });
          yield* runs.setEnabled({ id: mine, enabled: false });
          yield* until(sentNow, (sent) => sent.length > 0);

          // Two clicks at once, or from two devices.
          const paused = yield* Effect.all([runs.pauseAll, runs.pauseAll], {
            concurrency: "unbounded",
          });
          assert.deepStrictEqual(paused.map((each) => each.paused).toSorted(), [0, 4]);
          assert.deepStrictEqual(yield* stateNow, {
            "Chaque minute": "together",
            "Sur appel": "together",
            "Déjà en pause": "paused",
            interval: "together",
            webhook: "together",
            paused: "paused",
          });
          const before = [(yield* runsNow).length, (yield* sentNow).length];
          assert.strictEqual(yield* calling(called), "paused");
          assert.strictEqual((yield* callTask)._tag, "disabled");
          yield* passed(later(600));
          assert.deepStrictEqual([(yield* runsNow).length, (yield* sentNow).length], before);
        }),
        { isLabsOn },
      );
      const before = (yield* onDisk(sentNow)).length;
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* passed(later(900));
          assert.lengthOf(yield* sentNow, before);
          const resumed = yield* Effect.all([runs.resumeAll, runs.resumeAll], {
            concurrency: "unbounded",
          });
          assert.deepStrictEqual(resumed.map((each) => each.resumed).toSorted(), [0, 4]);
          assert.deepStrictEqual(yield* stateNow, {
            "Chaque minute": "on",
            "Sur appel": "on",
            "Déjà en pause": "paused",
            interval: "on",
            webhook: "on",
            paused: "paused",
          });
          yield* until(sentNow, (sent) => sent.length > before);
        }),
        { isLabsOn },
      );
    }),
  ),
);

it.effect("leaves nothing for a bot to turn on, not even what it had paused before", () =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot } = yield* machine([INTERVAL, { ...INTERVAL, task_id: "before" }]);
      yield* boot(
        Effect.gen(function* () {
          const { tasks } = yield* Automations.Automations;
          const turn = (id: string, enabled: 0 | 1) =>
            tasks
              .change(id, (known) => Effect.succeed(known && { ...known.row, enabled }), {
                botId: BotId.make("hugo"),
              })
              .pipe(Effect.map(({ task }) => task?.row.enabled));
          yield* turn("before", 0);
          assert.strictEqual(yield* turn("before", 1), 1);
          yield* turn("before", 0);

          yield* (yield* AutomationRuns.AutomationRuns).pauseAll;
          assert.strictEqual(yield* turn("before", 1), 0);
          assert.strictEqual(yield* turn("interval", 1), 0);
          // Run by hand, as a bot can ask, it stays paused.
          yield* (yield* ScheduledTaskService.ScheduledTaskService).runNow({
            id: ScheduledTaskId.make("interval"),
          });
          assert.deepStrictEqual(yield* stateNow, { before: "paused", interval: "together" });
        }),
        { isLabsOn },
      );
    }),
  ),
);

it.effect("leaves the run under way to its end, and starts none of those behind it", () =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot } = yield* machine([INTERVAL]);
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const automations = yield* Automations.Automations;
          const id = yield* made(
            "Longue",
            { type: "webhook" },
            { id: "rest", title: "", type: "wait", duration: { amount: 20, unit: "minutes" } },
          );
          const own = Effect.map(runsNow, (all) =>
            all
              .filter(({ workflow }) => workflow === Automations.workflowName(id))
              .map(({ status }) => status),
          );
          assert.strictEqual(yield* calling(id), "started");
          const pausing = Effect.map(automations.held, (held) => held.pausing);
          yield* until(pausing, (now) => now?.underWay === 1);
          assert.strictEqual(yield* calling(id), "started");
          assert.strictEqual(yield* calling(id), "started");
          yield* until(sentNow, (sent) => sent.length > 0);
          assert.deepStrictEqual(yield* until(pausing, (now) => now?.underWay === 1), {
            active: 2,
            underWay: 1,
            waiting: 2,
          });
          yield* runs.pauseAll;
          assert.deepStrictEqual((yield* own).slice(1), ["cancelled", "cancelled"]);
          assert.deepStrictEqual(yield* pausing, { active: 0, underWay: 1, waiting: 0 });
          yield* until(own, ([first]) => first === "completed");
          assert.lengthOf(yield* own, 3);
        }),
        { isLabsOn },
      );
    }),
  ),
);

it.effect.each([
  { kind: "a time that came", task: INTERVAL, comes: Effect.void },
  { kind: "a call that was accepted", task: CALLED, comes: Effect.asVoid(callTask) },
])("$kind while the engine was away starts nothing after the pause", ({ comes, task }) =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot } = yield* machine([task]);
      let isAsked = false;
      let isAway = true;
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* comes;
          // It is being started, again and again, when the pause comes.
          yield* until(
            Effect.sync(() => isAsked),
            Boolean,
          );
          yield* runs.pauseAll;
          isAway = false;
          const now = yield* DateTime.now;
          yield* passed(DateTime.formatIso(DateTime.add(now, { minutes: 5 })));
          assert.deepStrictEqual(yield* sentNow, []);
          assert.deepStrictEqual(yield* runsNow, []);
          // Nor once it is on again: the call was turned down, the time is past.
          yield* runs.resumeAll;
          if (task === CALLED) {
            yield* TestClock.adjust("5 minutes");
            assert.deepStrictEqual(yield* sentNow, []);
          } else yield* until(sentNow, (sent) => sent.length > 0);
        }),
        {
          isLabsOn,
          isEngineAway: () => {
            isAsked = true;
            return isAway && "lacking";
          },
        },
      );
    }),
  ),
);

it.effect("calls that come as it pauses start before it or not at all", () =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot } = yield* machine([]);
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const ids = yield* Effect.forEach(["A", "B", "C"], (name) =>
            made(name, { type: "webhook" }),
          );
          const calls = yield* Effect.forkChild(
            Effect.forEach([...ids, ...ids, ...ids], calling, { concurrency: "unbounded" }),
          );
          yield* Effect.yieldNow;
          yield* runs.pauseAll;
          const stored = (yield* runsNow).length;
          const outcomes = yield* Fiber.join(calls);
          assert.isTrue(outcomes.every((each) => each === "started" || each === "paused"));
          assert.include(outcomes, "paused");
          assert.lengthOf(
            outcomes.filter((each) => each === "started"),
            stored,
          );
          yield* passed(later(120));
          assert.lengthOf(yield* runsNow, stored);
        }),
        { isLabsOn },
      );
    }),
  ),
);

it.effect("says which cannot be on again, and leaves alone what a person changed since", () =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot } = yield* machine([ONCE, CALLED]);
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const mine = yield* made("La mienne", { type: "webhook" });
          yield* runs.pauseAll;
          yield* runs.setEnabled({ id: mine, enabled: true });
          yield* runs.setEnabled({ id: mine, enabled: false });
          yield* passed(later(180));
          const { refused, resumed } = yield* runs.resumeAll;
          assert.deepStrictEqual([resumed, refused.map(({ name }) => name)], [1, ["Une fois"]]);
          assert.deepStrictEqual(yield* stateNow, {
            "La mienne": "paused",
            once: "paused",
            webhook: "on",
          });
          assert.deepStrictEqual(yield* runs.resumeAll, { resumed: 0, refused: [] });
          assert.deepStrictEqual(yield* sentNow, []);
        }),
        { isLabsOn },
      );
    }),
  ),
);

/** Calls of a group go together, ten minutes after the first; the same one twice is one. */
const GROUPED: OldTask = {
  ...CALLED,
  schedule_json: JSON.stringify({
    type: "webhook",
    signature: null,
    dedupe: {
      replayKey: "{{headers.content-type}}",
      coalesceKey: "{{headers.content-type}}",
      coalesceWindowSeconds: 600,
    },
  }),
};
const callsNow = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    kept: yield* sql<{ readonly state: string }>`
      SELECT state FROM scheduled_task_webhook_pending ORDER BY due_at, rowid
    `.pipe(Effect.map((rows) => rows.map(({ state }) => state))),
    log: yield* sql<{ readonly outcome: string; readonly error: string | null }>`
      SELECT outcome, error FROM scheduled_task_webhook_deliveries ORDER BY received_at, rowid
    `,
  };
});
const REFUSED = {
  outcome: "dispatch_failed",
  error: "The task was paused before this delivery ran.",
};
const outcomeOf = Effect.map(callTask, (answer) =>
  answer._tag === "accepted" ? answer.outcome : answer._tag,
);
const pausingNow = Effect.flatMap(Automations.Automations, ({ held }) =>
  Effect.map(held, ({ pausing }) => pausing),
);
const passes = Effect.fnUntraced(function* (minutes: number) {
  yield* passed(DateTime.formatIso(DateTime.add(yield* DateTime.now, { minutes })));
});

it.effect("a call that waits for its group is dropped, and can be sent again", () =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot } = yield* machine([GROUPED]);
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          assert.strictEqual(yield* outcomeOf, "accepted");
          assert.deepStrictEqual(yield* pausingNow, { active: 1, underWay: 0, waiting: 1 });
          yield* runs.pauseAll;
          assert.deepStrictEqual(yield* callsNow, { kept: [], log: [REFUSED] });
          yield* passes(1);
          yield* runs.resumeAll;
          yield* passes(12);
          assert.deepStrictEqual(yield* sentNow, []);
          assert.strictEqual(yield* outcomeOf, "accepted");
          yield* until(sentNow, (sent) => sent.length > 0);
        }),
        { isLabsOn },
      );
    }),
  ),
);

it.effect("a call behind one whose prompt is still to be sent is dropped, and only that one", () =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot } = yield* machine([CALLED]);
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const automations = yield* Automations.Automations;
          const { automationId: id } = (yield* automations.tasks.get("webhook"))!;
          const { draft, publishedVersion } = yield* automations.get({ id });
          const saved = yield* automations.updateDraft({
            id,
            revision: draft.revision,
            graph: {
              ...draft.graph,
              steps: [
                ...draft.graph.steps,
                { id: "rest", title: "", type: "wait", duration: { amount: 5, unit: "minutes" } },
              ],
              links: [
                { from: "trigger", to: "rest" },
                { from: "rest", to: "prompt" },
              ],
            },
          });
          yield* automations.publish({
            id,
            baseVersion: publishedVersion,
            revision: saved.draft?.revision ?? -1,
          });
          assert.strictEqual(yield* outcomeOf, "accepted");
          yield* until(pausingNow, (now) => now?.underWay === 1);
          assert.strictEqual(yield* outcomeOf, "accepted");
          assert.deepStrictEqual(yield* pausingNow, { active: 1, underWay: 1, waiting: 1 });
          yield* runs.pauseAll;
          assert.deepStrictEqual((yield* callsNow).kept, ["running"]);
          yield* runs.resumeAll;
          yield* until(sentNow, (sent) => sent.length > 0);
          yield* passes(12);
          assert.lengthOf(yield* sentNow, 1);
          assert.deepStrictEqual(yield* callsNow, {
            kept: [],
            log: [{ outcome: "accepted", error: null }, REFUSED],
          });
        }),
        { isLabsOn },
      );
    }),
  ),
);

it.effect("a call in hand that nothing took yet is announced, and never goes", () =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot } = yield* machine([CALLED]);
      let isAway = true;
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          yield* callTask;
          yield* until(callsNow, ({ kept }) => kept[0] === "running");
          assert.deepStrictEqual(yield* pausingNow, { active: 1, underWay: 0, waiting: 1 });
          // Turned on again before its next try.
          yield* runs.pauseAll;
          yield* runs.resumeAll;
          isAway = false;
          yield* passes(5);
          assert.deepStrictEqual(yield* sentNow, []);
          assert.deepInclude(yield* callsNow, { kept: [] });
        }),
        { isLabsOn, isEngineAway: () => isAway && "lacking" },
      );
    }),
  ),
);

it.effect("a call that comes as the task is paused is refused, or dropped with the others", () =>
  scenario(
    Effect.gen(function* () {
      yield* at(NOON);
      const { boot } = yield* machine([GROUPED]);
      yield* boot(
        Effect.gen(function* () {
          const runs = yield* AutomationRuns.AutomationRuns;
          const outcomes = new Set<string>();
          for (let turns = 0; turns < 60; turns += 3) {
            const answer = yield* Effect.forkChild(outcomeOf);
            for (let turn = 0; turn < turns; turn += 1) yield* Effect.yieldNow;
            yield* runs.pauseAll;
            outcomes.add(yield* Fiber.join(answer));
            assert.deepStrictEqual((yield* callsNow).kept, [], `after ${turns} turns`);
            yield* runs.resumeAll;
          }
          assert.deepStrictEqual([...outcomes].toSorted(), ["accepted", "disabled"]);
          yield* passes(12);
          assert.deepStrictEqual(yield* sentNow, []);
        }),
        { isLabsOn },
      );
    }),
  ),
);
