import { type AutomationGraph, type AutomationId } from "@yunoo/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import { runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { WorkflowForge } from "../workflows/WorkflowForge.ts";
import { WorkflowDefinitions } from "../workflows/WorkflowRuntime.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as AutomationInbox from "./AutomationInbox.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import { fakeTracker, issueOf, pullRequestOf } from "./testing/fakeTracker.ts";

interface Started {
  readonly key: string;
  readonly trigger: unknown;
}

const setup = Effect.fnUntraced(function* (options: { readonly on?: boolean } = {}) {
  const started: Array<Started> = [];
  const tracker = fakeTracker();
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
    Layer.provide(
      Layer.mock(WorkflowDefinitions)({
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
    Layer.provide(Layer.succeed(WorkflowForge, tracker.service)),
    Layer.provideMerge(settings),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );
  return { started, tracker, layer };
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

          // Labs off: what comes in meanwhile starts nothing once it is back on.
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
            { id, baseVersion: changed.publishedVersion, revision: changed.draft.revision },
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
        yield* inbox.claim("run-1", "file", made.url);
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
    { count: 99, missed: [] },
    { count: 150, missed: ["Only the newest 100 pull requests of project-1 were read"] },
  ])("say when more new pull requests came in than one page holds ($count)", ({ count, missed }) =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith({ type: "pullRequestOpened", project: "project-1" });
        yield* runs.sweep;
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

describe("an issue that changes", () => {
  it.effect("starts a run once it moves to the state, and none for the issues already there", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        // Fifty issues already in triage when it is turned on.
        for (let index = 0; index < 50; index++) {
          tracker.issues.push(
            issueOf({ key: String(index), createdAt: "2026-12-23T08:30:00.000Z" }),
          );
        }
        const id = yield* automationWith(changedTo("Triage"));
        yield* runs.sweep;
        // Created in the backlog once it watches, then moved to triage.
        tracker.issues.push(
          issueOf({ key: "100", createdAt: "2026-12-23T09:00:20.000Z", state: "Backlog" }),
        );
        tracker.issues.push(
          issueOf({ key: "101", createdAt: "2026-12-23T09:00:20.000Z", state: "Backlog" }),
        );
        yield* at("2026-12-23T09:01:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 0);
        tracker.issues[50] = issueOf({
          key: "100",
          createdAt: "2026-12-23T09:00:20.000Z",
          updatedAt: "2026-12-23T09:01:30.000Z",
        });
        for (const minute of ["02", "03"]) {
          yield* at(`2026-12-23T09:${minute}:00.000Z`);
          yield* runs.sweep;
        }
        assert.deepStrictEqual(
          started.map((run) => run.key),
          [`changed:${id}:https://linear.app/atelier/issue/VEL-100:2026-12-23T09:01:30.000Z`],
        );

        // Its own run moves VEL-101 to triage: the change it made starts nothing.
        yield* inbox.issueChanged(id, tracker.issues[51]!.url, { state: "Triage" });
        tracker.issues[51] = issueOf({
          key: "101",
          createdAt: "2026-12-23T09:00:20.000Z",
          updatedAt: "2026-12-23T09:03:30.000Z",
        });
        yield* at("2026-12-23T09:04:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("looks at every issue changed since the last read, page after page", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const sql = yield* SqlClient.SqlClient;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(opened("project-1"));
        yield* runs.sweep;
        // 250 new issues in a minute: three pages.
        for (let index = 0; index < 250; index++) {
          const second = String(index % 60).padStart(2, "0");
          tracker.issues.push(
            issueOf({ key: String(index), createdAt: `2026-12-23T09:00:${second}.${index}Z` }),
          );
        }
        yield* at("2026-12-23T09:01:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 250);
        assert.isTrue(started.every((run) => run.key.startsWith(`opened:${id}:`)));

        // More than ten pages: the older ones are said to be missed.
        for (let index = 0; index < 1100; index++) {
          tracker.issues.push(
            issueOf({
              key: String(1000 + index),
              createdAt: "2026-12-23T09:01:30.000Z",
              state: "Backlog",
            }),
          );
        }
        yield* at("2026-12-23T09:02:00.000Z");
        yield* runs.sweep;
        const noted = yield* sql<{ readonly kind: string }>`SELECT kind FROM automation_events`;
        assert.deepStrictEqual(noted, [{ kind: "missed" }]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("says once when it cannot read, tries less and less often, and clears on reading", () =>
    Effect.gen(function* () {
      const { tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const automations = yield* Automations.Automations;
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        yield* automationWith(changedTo("Triage"));
        tracker.failing.reads = "The Linear account was disconnected.";
        // Every half minute for ten minutes: tried at 0, 2 and 6 minutes, then not before 14.
        for (let tick = 0; tick <= 20; tick++) {
          yield* TestClock.setTime(
            DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-23T09:00:00.000Z")) + tick * 30_000,
          );
          yield* runs.sweep;
        }
        assert.lengthOf(tracker.listings, 3);
        const [listed] = (yield* automations.list).automations;
        assert.strictEqual(listed?.problem, "The Linear account was disconnected.");
        const failures = (yield* inbox.list.pipe(Stream.take(1), Stream.runCollect))[0]!.items;
        assert.deepStrictEqual(
          failures.map((item) => item.kind),
          ["failure"],
        );

        tracker.failing.reads = null;
        yield* at("2026-12-23T09:30:00.000Z");
        yield* runs.sweep;
        assert.isUndefined((yield* automations.list).automations[0]?.problem);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("never starts on a change of an issue an automation created", () =>
    Effect.gen(function* () {
      const { started, tracker, layer } = yield* setup();
      yield* Effect.gen(function* () {
        yield* runMigrations();
        const runs = yield* AutomationRuns.AutomationRuns;
        const inbox = yield* AutomationInbox.AutomationInbox;
        yield* at("2026-12-23T09:00:00.000Z");
        const id = yield* automationWith(changedTo("Triage"));
        yield* runs.sweep;
        const made = issueOf({ key: "7", createdAt: "2026-12-23T09:00:10.000Z", state: "Backlog" });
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
        yield* inbox.claim("run-0", "file", made.url);
        yield* at("2026-12-23T09:01:00.000Z");
        yield* runs.sweep;
        tracker.issues[0] = {
          ...made,
          state: { name: "Triage", category: "open" },
          updatedAt: "2026-12-23T09:01:30.000Z",
        };
        yield* at("2026-12-23T09:02:00.000Z");
        yield* runs.sweep;
        assert.lengthOf(started, 0);
      }).pipe(Effect.provide(layer));
    }),
  );
});
