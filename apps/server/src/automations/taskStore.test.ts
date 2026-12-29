import {
  type AutomationGraph,
  type AutomationId,
  AUTOMATION_LIMITS,
  BotId,
} from "@yunoo/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Automations from "./Automations.ts";
import { scheduledThreadIds } from "../storageCleanup.ts";
import * as WebhookIntake from "../scheduledTasks/WebhookIntake.ts";
import { OLD_TASK, oldChange, oldRows, oldTask } from "./testing/oldTasks.ts";

/** What `use` finds once this Yunoo started on the database as it is. */
const started = <A, E, R>(
  use: (automations: Automations.Automations["Service"]) => Effect.Effect<A, E, R>,
) =>
  Effect.flatMap(Automations.Automations, use).pipe(
    Effect.provide(
      Automations.layer.pipe(
        Layer.provide(SecureRandom.layerWebCrypto),
        Layer.provide(ServerSettings.layerTest({ automationsEnabled: true })),
      ),
      { local: true },
    ),
  );
const onDatabase = Effect.provide(SqlitePersistence.layerMemory);

const later = "2027-01-04T08:00:00.000Z";
/** One of each kind, as they were left. */
const KINDS = [
  {
    ...OLD_TASK,
    task_id: "scheduled-task:interval",
    title: "Toutes les heures",
    next_run_at: "2027-01-01T09:00:00.000Z",
    last_run_at: "2027-01-01T08:00:00.000Z",
    last_run_status: "succeeded",
    run_count: 12,
    thread_id: "thread:kept",
    bot_id: "hugo",
    pending_outcome_thread_id: "thread:kept",
    pending_outcome_message_id: "message:1",
  },
  {
    ...OLD_TASK,
    task_id: "scheduled-task:fixed",
    title: "Lundi matin",
    schedule_json: '{"type":"fixed_time","timeOfDay":"09:00","weekdays":[1]}',
    next_run_at: later,
    thread_mode: "fresh_session",
    thread_id: "thread:fresh",
    created_by: "agent",
    creation_source: "mcp",
    last_run_at: "2026-12-28T08:00:00.000Z",
    last_run_status: "failed",
    last_run_error: "The run failed.",
    run_count: 3,
  },
  {
    ...OLD_TASK,
    task_id: "scheduled-task:once",
    title: "Une fois",
    schedule_json: `{"type":"once","runAt":"${later}"}`,
    next_run_at: later,
    thread_mode: "new_thread",
  },
  {
    ...OLD_TASK,
    task_id: "scheduled-task:webhook",
    title: "Appel",
    prompt: "Regarde {{body}}",
    enabled: 0,
    schedule_json:
      '{"type":"webhook","signature":{"header":"x-signature","encoding":"hex","prefix":""},"maxDeliveryAgeMinutes":null}',
    webhook_token: "address-of-the-task",
    webhook_secret: "key-of-the-task-1234",
    workspace_strategy_json: '{"type":"worktree","baseRef":"main"}',
  },
];

const PROMPT_FIRST: AutomationGraph["links"] = [{ from: "trigger", to: "prompt" }];
/** The owner puts a condition before the prompt, in the tab. */
const withCondition = (graph: AutomationGraph): AutomationGraph => ({
  ...graph,
  steps: [
    ...graph.steps,
    {
      id: "worth",
      title: "Utile ?",
      type: "condition",
      match: "all",
      rules: [{ left: [{ text: "oui" }], operator: "equals", right: [{ text: "oui" }] }],
    },
  ],
  links: [
    { from: "trigger", to: "worth" },
    { from: "worth", to: "prompt", branch: "yes" },
  ],
});
/** The owner changes the graph in the tab, and publishes it. */
const published = Effect.fnUntraced(function* (
  automations: Automations.Automations["Service"],
  id: AutomationId,
  change: (graph: AutomationGraph) => AutomationGraph,
) {
  const { draft, publishedVersion } = yield* automations.get({ id });
  const saved = yield* automations.updateDraft({
    id,
    revision: draft.revision,
    graph: change(draft.graph),
  });
  return yield* automations.publish({
    id,
    revision: saved.draft?.revision ?? -1,
    baseVersion: publishedVersion,
  });
});

describe("scheduled tasks held by automations", () => {
  it.effect("brings over each kind as it is, once, and leaves its row as it was", () =>
    Effect.gen(function* () {
      yield* Effect.forEach(KINDS, oldTask);
      const before = yield* oldRows;
      const found = yield* started((automations) =>
        Effect.all({ tasks: automations.tasks.all, list: automations.list }),
      );
      assert.deepStrictEqual(
        Object.fromEntries(found.tasks.map(({ row }) => [row.task_id, { ...row }])),
        Object.fromEntries(KINDS.map((row) => [row.task_id, row])),
      );
      assert.deepStrictEqual(yield* oldRows, before);
      assert.sameDeepMembers(
        found.list.automations.map(({ name, enabled, trigger, steps, nextRunAt, lastRun }) => ({
          name,
          enabled,
          trigger,
          steps,
          nextRunAt,
          lastRun: lastRun?.status ?? null,
        })),
        [
          {
            name: "Toutes les heures",
            enabled: true,
            trigger: "scheduledTask",
            steps: ["bot"],
            nextRunAt: "2027-01-01T09:00:00.000Z",
            lastRun: "completed",
          },
          {
            name: "Lundi matin",
            enabled: true,
            trigger: "scheduledTask",
            steps: ["prompt"],
            nextRunAt: later,
            lastRun: "stopped",
          },
          {
            name: "Une fois",
            enabled: true,
            trigger: "scheduledTask",
            steps: ["prompt"],
            nextRunAt: later,
            lastRun: null,
          },
          {
            name: "Appel",
            enabled: false,
            trigger: "scheduledTask",
            steps: ["prompt"],
            nextRunAt: null,
            lastRun: null,
          },
        ],
      );

      // Started again, twice: nothing new, and the same automations.
      for (const _ of [1, 2]) {
        const again = yield* started((automations) => automations.tasks.all);
        assert.deepStrictEqual(again, found.tasks);
      }
      assert.deepStrictEqual(yield* oldRows, before);
    }).pipe(onDatabase),
  );

  it.effect("brings over a task larger than an automation may be, whole, and lets it shrink", () =>
    Effect.gen(function* () {
      const prompt = "é".repeat(AUTOMATION_LIMITS.graphBytes);
      yield* oldTask({ task_id: "large", prompt });
      yield* started((automations) =>
        Effect.gen(function* () {
          const task = (yield* automations.tasks.get("large"))!;
          assert.strictEqual(task.row.prompt, prompt);
          const id = task.automationId;
          yield* automations.setEnabled({ id, enabled: false });
          assert.strictEqual((yield* automations.tasks.get("large"))?.row.enabled, 0);
          yield* automations.setEnabled({ id, enabled: true });

          const { draft } = yield* automations.get({ id });
          const saying = (text: string): AutomationGraph => ({
            ...draft.graph,
            steps: draft.graph.steps.map((step) =>
              step.type === "prompt" ? { ...step, prompt: text } : step,
            ),
          });
          const refused = yield* Effect.flip(
            automations.updateDraft({ id, revision: draft.revision, graph: saying(`${prompt}!`) }),
          );
          assert.strictEqual(refused._tag, "AutomationGraphTooLargeError");
          // Shorter is saved, though it is still larger than others may be.
          const shorter = prompt.slice(1);
          yield* published(automations, id, () => saying(shorter));
          assert.strictEqual((yield* automations.tasks.get("large"))?.row.prompt, shorter);
          yield* published(automations, id, () => saying("Court"));
          assert.strictEqual((yield* oldRows)[0]?.["prompt"], "Court");
          yield* automations.delete({ id });
          assert.deepStrictEqual(yield* oldRows, []);
        }),
      );
    }).pipe(onDatabase),
  );

  it.effect("leaves a task it cannot read as it was, and brings over the others", () =>
    Effect.gen(function* () {
      yield* oldTask({ task_id: "broken-schedule", schedule_json: "no JSON" });
      yield* oldTask({ task_id: "broken-mode", interaction_mode: "of another time" });
      yield* oldTask({ task_id: "broken-model", model_selection_json: '{"model":1}' });
      yield* oldTask({ task_id: "fine" });
      const before = yield* oldRows;
      const tasks = yield* started((automations) => automations.tasks.all);
      assert.deepStrictEqual(
        tasks.map(({ row }) => row.task_id),
        ["fine"],
      );
      assert.deepStrictEqual(yield* oldRows, before);
    }).pipe(onDatabase),
  );

  it.effect("keeps the old row what the automation is, through every change made to it", () =>
    Effect.gen(function* () {
      yield* oldTask({ task_id: "one", next_run_at: later, webhook_token: null });
      yield* started((automations) =>
        Effect.gen(function* () {
          const row = Effect.map(oldRows, (rows) => rows[0]!);
          const { automationId: id } = (yield* automations.tasks.get("one"))!;
          yield* automations.updateDraft({ id, revision: 1, name: "Compte rendu" });
          assert.strictEqual((yield* row)["title"], "Compte rendu");

          // Another prompt neither delays the next run nor repeats it.
          yield* published(automations, id, (graph) => ({
            ...graph,
            steps: graph.steps.map((step) =>
              step.type === "prompt" ? { ...step, prompt: "Autre chose" } : step,
            ),
          }));
          assert.include(yield* row, { prompt: "Autre chose", next_run_at: later, enabled: 1 });

          // Another time counts from now, and the list never shows the one before.
          yield* published(automations, id, (graph) => ({
            ...graph,
            trigger: { type: "scheduledTask", schedule: { type: "interval", everyMs: 60_000 } },
          }));
          const now = DateTime.toEpochMillis(yield* DateTime.now);
          const next = DateTime.formatIso(DateTime.makeUnsafe(now + 60_000));
          assert.include(yield* row, {
            schedule_json: '{"type":"interval","everyMs":60000}',
            next_run_at: next,
          });
          assert.strictEqual((yield* automations.list).automations[0]?.nextRunAt, next);

          yield* automations.setEnabled({ id, enabled: false });
          assert.include(yield* row, { enabled: 0, next_run_at: null });
          assert.strictEqual((yield* automations.list).automations[0]?.nextRunAt, null);
          yield* automations.setEnabled({ id, enabled: true });
          assert.include(yield* row, { enabled: 1, next_run_at: next });

          // On another trigger, it is no task any more: an earlier Yunoo finds it paused.
          yield* published(automations, id, (graph) => ({
            ...graph,
            trigger: { type: "manual" },
            steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Fait" }] }],
            links: [{ from: "trigger", to: "tell" }],
          }));
          assert.include(yield* row, { enabled: 0, next_run_at: null });
          assert.strictEqual((yield* automations.list).automations[0]?.nextRunAt, null);
          assert.deepStrictEqual(yield* automations.tasks.all, []);
        }),
      );
      // Nor does the next start make a second automation of that row.
      const { automations } = yield* started((each) => each.list);
      assert.deepStrictEqual(
        automations.map(({ name, trigger }) => ({ name, trigger })),
        [{ name: "Compte rendu", trigger: "manual" }],
      );
    }).pipe(onDatabase),
  );

  it.effect("writes the automation and its row together, or neither", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* oldTask({ task_id: "one" });
      yield* started((automations) =>
        Effect.gen(function* () {
          const before = yield* automations.tasks.all;
          yield* sql`
            CREATE TRIGGER no_copy BEFORE UPDATE ON scheduled_tasks
            BEGIN SELECT RAISE(ABORT, 'full'); END
          `;
          const change = automations.tasks.change("one", (task) =>
            Effect.succeed({ ...task!.row, prompt: "Autre chose", enabled: 0 }),
          );
          assert.strictEqual((yield* Effect.exit(change))._tag, "Failure");
          assert.deepStrictEqual(yield* automations.tasks.all, before);
          yield* sql`DROP TRIGGER no_copy`;
          yield* change;
          assert.include((yield* oldRows)[0], { prompt: "Autre chose", enabled: 0 });
          assert.include((yield* automations.tasks.get("one"))?.row, {
            prompt: "Autre chose",
            enabled: 0,
          });
        }),
      );
    }).pipe(onDatabase),
  );

  it.effect("brings over what storage refused at the start, once it takes it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* oldTask({ task_id: "one" });
      yield* oldTask({ task_id: "two" });
      yield* sql`
        CREATE TRIGGER full BEFORE INSERT ON automation_tasks WHEN NEW.task_id = 'one'
        BEGIN SELECT RAISE(ABORT, 'full'); END
      `;
      yield* started((automations) =>
        Effect.gen(function* () {
          const ids = Effect.map(automations.tasks.all, (all) => all.map(({ row }) => row.task_id));
          assert.deepStrictEqual(yield* ids, ["two"]);
          // Nothing of the one that failed is left behind, such as an automation of no task.
          assert.lengthOf((yield* automations.list).automations, 1);
          yield* sql`DROP TRIGGER full`;
          yield* automations.tasks.reconcile;
          assert.sameMembers(yield* ids, ["one", "two"]);
        }),
      );
    }).pipe(onDatabase),
  );

  it.effect("takes what an earlier Yunoo changed, and keeps all it does not know of", () =>
    Effect.gen(function* () {
      yield* Effect.forEach(["ran", "edited", "deleted", "remade", "apart"], (task_id) =>
        oldTask({ task_id, next_run_at: later }),
      );
      const ids = yield* started((automations) =>
        Effect.gen(function* () {
          const all = yield* automations.tasks.all;
          const idOf = (task: string) => all.find(({ row }) => row.task_id === task)!.automationId;
          // The owner added a message after the prompt of this one.
          yield* published(automations, idOf("edited"), (graph) => ({
            ...graph,
            steps: [
              ...graph.steps,
              { id: "tell", title: "", type: "notify", message: [{ text: "Fait" }] },
            ],
            links: [...PROMPT_FIRST, { from: "prompt", to: "tell" }],
          }));
          return { edited: idOf("edited"), remade: idOf("remade"), apart: idOf("apart") };
        }),
      );

      const at = "2027-01-04T09:00:00.000Z";
      yield* oldChange("ran", {
        next_run_at: at,
        last_run_at: later,
        last_run_status: "succeeded",
        run_count: 1,
        thread_id: "thread:opened",
        updated_at: later,
      });
      yield* oldChange("edited", { title: "Autre nom", prompt: "Autre chose", enabled: 0 });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM scheduled_tasks WHERE task_id IN ('deleted', 'remade')`;
      yield* oldTask({ task_id: "remade", title: "Refaite", created_at: later });
      yield* oldTask({ task_id: "new", title: "Faite entre-temps" });
      yield* oldChange("apart", { schedule_json: "no JSON" });

      yield* started((automations) =>
        Effect.gen(function* () {
          const row = (id: string) => Effect.map(automations.tasks.get(id), (task) => task?.row);
          assert.include(yield* row("ran"), {
            next_run_at: at,
            last_run_at: later,
            last_run_status: "succeeded",
            run_count: 1,
            thread_id: "thread:opened",
          });
          const edited = (yield* automations.tasks.get("edited"))!;
          assert.include(edited, { automationId: ids.edited, addedSteps: 1, sendsFirst: true });
          assert.include(edited.row, { title: "Autre nom", prompt: "Autre chose", enabled: 0 });
          assert.strictEqual(yield* row("deleted"), undefined);
          const remade = (yield* automations.tasks.get("remade"))!;
          assert.notStrictEqual(remade.automationId, ids.remade);
          assert.include(remade.row, { title: "Refaite", created_at: later });
          assert.strictEqual((yield* row("new"))?.title, "Faite entre-temps");
          // Broken since: what the automation says is still there, and still runs.
          assert.include(yield* row("apart"), {
            schedule_json: OLD_TASK.schedule_json,
            next_run_at: later,
          });
          assert.lengthOf((yield* automations.list).automations, 5);
        }),
      );
    }).pipe(onDatabase),
  );

  it.effect("keeps who wrote a prompt with its words, in every version and across versions", () =>
    Effect.gen(function* () {
      const arthur = BotId.make("arthur");
      yield* oldTask({ task_id: "legacy", bot_id: "arthur", prompt: "Before" });
      yield* oldTask({ task_id: "mine", prompt: "Mine" });
      const who = Effect.fnUntraced(function* (
        { tasks }: Automations.Automations["Service"],
        task: string,
        prompt: string,
      ) {
        return yield* tasks.writerOf((yield* tasks.get(task))!.automationId, prompt);
      });
      const write = (
        { tasks }: Automations.Automations["Service"],
        prompt: string,
        agent?: { readonly botId: BotId | null },
      ) => tasks.change("mine", (task) => Effect.succeed({ ...task!.row, prompt }), agent);
      yield* started((automations) =>
        Effect.gen(function* () {
          // Nothing said who wrote it: a bot was to send it.
          assert.strictEqual(yield* who(automations, "legacy", "Before"), arthur);
          assert.isNull(yield* who(automations, "mine", "Mine"));
          yield* write(automations, "Mine", { botId: arthur });
          assert.isNull(yield* who(automations, "mine", "Mine"));
          yield* write(automations, "Arthur's", { botId: arthur });
          yield* write(automations, "Reworded", { botId: null });
          yield* write(automations, "Mine again");
          assert.strictEqual(yield* who(automations, "mine", "Arthur's"), arthur);
          assert.strictEqual(yield* who(automations, "mine", "Reworded"), arthur);
          assert.isNull(yield* who(automations, "mine", "Mine again"));
        }),
      );
      // An earlier Yunoo keeps no trace of who changes what.
      yield* oldChange("legacy", { prompt: "Changed there", bot_id: null });
      yield* oldChange("mine", { prompt: "Changed there too" });
      yield* started((automations) =>
        Effect.gen(function* () {
          assert.strictEqual(yield* who(automations, "legacy", "Changed there"), arthur);
          assert.isNull(yield* who(automations, "mine", "Changed there too"));
        }),
      );
    }).pipe(onDatabase),
  );

  it.effect("reads the calls to the address a task had, and none once the task is deleted", () =>
    Effect.gen(function* () {
      const [, , , webhook] = KINDS;
      yield* oldTask(webhook!);
      yield* started((automations) =>
        Effect.gen(function* () {
          const intake = yield* WebhookIntake.WebhookIntake;
          const call = { stream: Stream.make(new Uint8Array([1, 2])) };
          const address = { hookId: "scheduled-task:webhook", token: "address-of-the-task" };
          assert.deepStrictEqual(yield* intake.read(address, call), new Uint8Array([1, 2]));
          const other = { ...address, token: "address-of-another" };
          assert.strictEqual(yield* Effect.flip(intake.read(other, call)), "not_found");
          yield* automations.tasks.remove(({ row }) => row.task_id === address.hookId);
          assert.strictEqual(yield* Effect.flip(intake.read(address, call)), "not_found");
        }),
      ).pipe(Effect.provide(WebhookIntake.layer.pipe(Layer.provide(NodeCrypto.layerDigest))));
    }).pipe(onDatabase),
  );

  it.effect("names the threads its tasks go on in, whose folders are kept", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* oldTask({ task_id: "on", thread_id: "thread:on" });
      yield* oldTask({ task_id: "waits", thread_id: "thread:waits" });
      yield* oldTask({ task_id: "off", thread_id: "thread:off", enabled: 0 });
      yield* oldTask({ task_id: "none" });
      yield* oldTask({ task_id: "unread", thread_id: "thread:unread", schedule_json: "?" });
      yield* started((automations) =>
        Effect.gen(function* () {
          const waits = (yield* automations.tasks.get("waits"))!;
          // Its copy is paused, for an earlier Yunoo; the task is not.
          yield* published(automations, waits.automationId, withCondition);
          assert.sameMembers(yield* scheduledThreadIds(sql), [
            "thread:on",
            "thread:waits",
            "thread:unread",
          ]);
        }),
      );
    }).pipe(onDatabase),
  );

  it.effect("goes to an earlier Yunoo paused with a step first, and comes back as it was", () =>
    Effect.gen(function* () {
      yield* oldTask({ task_id: "on", next_run_at: later });
      yield* oldTask({ task_id: "off", enabled: 0 });
      const before = yield* started((automations) =>
        Effect.gen(function* () {
          for (const { automationId } of yield* automations.tasks.all) {
            yield* published(automations, automationId, withCondition);
          }
          return yield* automations.tasks.all;
        }),
      );
      // That one knows the prompt alone: it would send what the owner made wait.
      assert.deepStrictEqual(
        (yield* oldRows).map((row) => [row["enabled"], row["next_run_at"]]),
        [
          [0, null],
          [0, null],
        ],
      );
      const back = yield* started((automations) => automations.tasks.all);
      assert.deepStrictEqual(back, before);
      assert.deepStrictEqual(
        back.map(({ row, sendsFirst }) => [row.task_id, row.enabled, row.next_run_at, sendsFirst]),
        [
          ["off", 0, null, false],
          ["on", 1, later, false],
        ],
      );
      // Whatever that one did to the rest of the task, it does not leave it paused.
      yield* oldChange("on", { prompt: "Autre chose" });
      const [, on] = yield* started((automations) => automations.tasks.all);
      assert.include(on?.row, { prompt: "Autre chose", enabled: 1, next_run_at: later });
    }).pipe(onDatabase),
  );
});
