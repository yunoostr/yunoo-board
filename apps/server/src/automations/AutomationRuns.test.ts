import { type AutomationGraph, type AutomationId } from "@yunoo/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import { runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";

interface Started {
  readonly key: string;
  readonly trigger: unknown;
}

const setup = Effect.fnUntraced(function* (options: { readonly on?: boolean } = {}) {
  const started: Array<Started> = [];
  const settings = ServerSettings.layerTest({ automationsEnabled: options.on ?? true });
  const layer = AutomationRuns.layerTest.pipe(
    Layer.provideMerge(Layer.mergeAll(Automations.layer, AutomationInbox.layer)),
    Layer.provide(
      Layer.mock(Workflows.Workflows)({
        start: (_workflow, input, start) =>
          Effect.sync(() => {
            started.push({ key: start.idempotencyKey, trigger: input });
            return { runId: `run-${started.length}` };
          }),
      }),
    ),
    Layer.provide(Layer.mock(WorkflowDefinitions)({})),
    Layer.provideMerge(settings),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );
  return { started, layer };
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

describe("AutomationRuns", () => {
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
