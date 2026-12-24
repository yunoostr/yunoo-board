import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Ref from "effect/Ref";
import * as Logger from "effect/Logger";
import * as Console from "effect/Console";
import * as NodeUtil from "node:util";
import type { DatabaseMigrationProgress as Progress } from "@yunoo/contracts";
import {
  databaseMigrationProgress,
  DATABASE_MIGRATION_PROGRESS_MESSAGE,
} from "@yunoo/shared/databaseMigrationLog";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";

import { migrationManifest, runMigrations } from "./Migrations.ts";

const v2Migrations = migrationManifest.filter(([id]) => id >= 55);
const newerMigrationId = Math.max(...migrationManifest.map(([id]) => id)) + 1;

const history = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
    SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  return rows.map((row) => [row.migration_id, row.name] as const);
});

const v2TableCount = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'orchestration_v2_%'
  `;
  return rows.length;
});

describe("runMigrations", () => {
  it.effect("refuses to start when another migration took a V2 id", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 54 });
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES (55, 'FutureMainMigration')
      `;
      const before = yield* history;

      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 54 }), []);
      const exit = yield* Effect.exit(runMigrations());

      assert.isTrue(Exit.isFailure(exit));
      assert.include(String(exit), "55_OrchestrationV2 (recorded: FutureMainMigration)");
      assert.deepStrictEqual(yield* history, before);
      assert.strictEqual(yield* v2TableCount, 0);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("upgrades a database at exactly 54, then rechecks it without a write lock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 54 });
      const current = yield* Ref.make<Progress | null>(null);
      const steps: Array<Progress | null> = [];
      const loggedSteps: Array<Progress | null> = [];
      let output = "";
      const pretty = Logger.consolePretty({ mode: "tty", colors: false });
      const logger = Logger.make((options) => {
        pretty.log(options);
        if (String(options.message).startsWith(DATABASE_MIGRATION_PROGRESS_MESSAGE)) {
          steps.push(Ref.getUnsafe(current));
          loggedSteps.push(databaseMigrationProgress(output.slice(-4_000)));
        }
      });
      assert.deepStrictEqual(
        yield* runMigrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
          Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
          Effect.provideService(Console.Console, {
            ...globalThis.console,
            log: (...args) => {
              output += `${NodeUtil.format(...args)}\n`;
            },
          }),
        ),
        v2Migrations,
      );
      assert.deepStrictEqual(
        steps,
        v2Migrations.map((_, index) => ({ current: index + 1, total: v2Migrations.length })),
      );
      assert.deepStrictEqual(loggedSteps, steps);
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(
        yield* runMigrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
        ),
        [],
      );
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(yield* history, migrationManifest);
      assert.isAbove(yield* v2TableCount, 0);

      // query_only rejects BEGIN IMMEDIATE, which CLI startup would otherwise take on the live database.
      yield* sql`PRAGMA query_only = ON`;
      assert.deepStrictEqual(yield* runMigrations(), []);
      assert.deepStrictEqual(yield* history, migrationManifest);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("keeps the migrations that finished before a later one failed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 81 });
      yield* sql`CREATE TABLE orchestration_v2_projection_turn_item_counts (thread_id TEXT)`;

      const current = yield* Ref.make<Progress | null>(null);
      const exit = yield* Effect.exit(
        runMigrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
        ),
      );

      assert.isTrue(Exit.isFailure(exit));
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(
        yield* history,
        migrationManifest.filter(([id]) => id <= 84),
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("still starts after a newer build recorded a later V2 migration", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name)
        VALUES (${newerMigrationId}, 'NewerV2Migration')
      `;

      assert.deepStrictEqual(yield* runMigrations(), []);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("deletes auth rows that carry the removed cloud relay scopes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 142 });
      const link = (id: string, scopes: ReadonlyArray<string>, requiresApproval: number) => sql`
        INSERT INTO auth_pairing_links (
          id, credential, method, scopes, subject, created_at, expires_at, requires_connect_approval
        )
        VALUES (
          ${id}, ${`credential-${id}`}, 'one-time-token', ${JSON.stringify(scopes)}, 'pairing-link',
          '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', ${requiresApproval}
        )
      `;
      const session = (id: string, scopes: ReadonlyArray<string>) => sql`
        INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
        VALUES (
          ${id}, 'client', ${JSON.stringify(scopes)}, 'bearer-access-token',
          '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z'
        )
      `;
      yield* link("kept", ["orchestration:read"], 0);
      yield* link("relay-scope", ["orchestration:read", "relay:read"], 0);
      yield* link("relay-approval", ["orchestration:read"], 1);
      yield* session("kept", ["orchestration:read"]);
      yield* session("relay-scope", ["relay:write"]);

      yield* runMigrations();

      assert.deepStrictEqual(yield* sql`SELECT id FROM auth_pairing_links`, [{ id: "kept" }]);
      assert.deepStrictEqual(yield* sql`SELECT session_id FROM auth_sessions`, [
        { session_id: "kept" },
      ]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("adds the automation tables without touching tasks or workflow runs", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 146 });
      yield* sql`
        INSERT INTO scheduled_tasks (
          task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
          workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
          created_by, creation_source, created_at, updated_at, next_run_at, last_run_at,
          last_run_status, last_run_error, run_count
        )
        VALUES (
          'task-1', 'Triage', 'Triage the issues', 1, '{"type":"interval","everyMs":60000}',
          'project-1', NULL, '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5"}',
          'full-access', 'default', 'user', 'web', '2026-12-01T00:00:00.000Z',
          '2026-12-01T00:00:00.000Z', '2026-12-01T00:01:00.000Z', NULL, 'never', NULL, 0
        )
      `;
      const schemaOf = sql`
        SELECT name, sql FROM sqlite_master
        WHERE name LIKE 'scheduled%' OR name LIKE 'workflow%' ORDER BY name
      `;
      const before = { tasks: yield* sql`SELECT * FROM scheduled_tasks`, schema: yield* schemaOf };

      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 155 }), [
        [147, "Automations"],
        [148, "AutomationRuns"],
        [149, "AutomationWatches"],
        [150, "BotAppAccess"],
        [151, "AutomationIssuesSeen"],
        [152, "AutomationPausedAt"],
        [153, "AutomationHeldStarts"],
        [154, "AutomationHooks"],
        [155, "AutomationPausedBy"],
      ]);

      assert.deepStrictEqual(
        { tasks: yield* sql`SELECT * FROM scheduled_tasks`, schema: yield* schemaOf },
        before,
      );
      assert.lengthOf(yield* sql`SELECT * FROM automations`, 0);
      assert.lengthOf(yield* sql`SELECT * FROM automation_versions`, 0);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("adds a task's bot without losing tasks, and drops back cleanly", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 143 });
      yield* sql`
        INSERT INTO scheduled_tasks (
          task_id, title, prompt, enabled, schedule_json, project_id, thread_id,
          workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
          created_by, creation_source, created_at, updated_at, next_run_at, last_run_at,
          last_run_status, last_run_error, run_count
        )
        VALUES (
          'task-1', 'Triage', 'Triage the issues', 1, '{"type":"interval","everyMs":60000}',
          'project-1', NULL, '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5"}',
          'full-access', 'default', 'user', 'web', '2026-12-01T00:00:00.000Z',
          '2026-12-01T00:00:00.000Z', '2026-12-01T00:01:00.000Z', NULL, 'never', NULL, 0
        )
      `;
      const before = yield* sql`SELECT * FROM scheduled_tasks`;

      yield* runMigrations();

      const after = yield* sql`SELECT * FROM scheduled_tasks`;
      assert.deepStrictEqual(after, [{ ...before[0], bot_id: null }]);
      // Rolling back is one statement, and leaves the rows as they were.
      yield* sql`ALTER TABLE scheduled_tasks DROP COLUMN bot_id`;
      assert.deepStrictEqual(yield* sql`SELECT * FROM scheduled_tasks`, before);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect(
    "strips image bytes stored in older versions from tool rows with a viewedImagePath",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 131 });
        const data = "iVBORw0KGgo".padEnd(4096, "A");
        const payload = {
          id: "item-read",
          threadId: "thread-1",
          type: "dynamic_tool",
          status: "completed",
          toolName: "Read",
          viewedImagePath: "/repo/shot.png",
          input: { file_path: "/repo/shot.png" },
          output: {
            content: [{ type: "image", source: { type: "base64", data, media_type: "image/png" } }],
            structuredContent: { type: "image", file: { type: "image/png", sizeBytes: 3072 } },
          },
        };
        yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items (
          turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
        )
        VALUES (
          'item-read', 'thread-1', 1, 'dynamic_tool', 'completed',
          '2026-12-01T00:00:00.000Z', ${JSON.stringify(payload)}
        )
      `;
        yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at,
          command_id, causation_event_id, correlation_id, actor_kind, payload_json, metadata_json,
          application_event_version
        )
        VALUES (
          'event-read', 'thread', 'thread-1', 0, 'turn-item.updated', '2026-12-01T00:00:00.000Z',
          NULL, NULL, NULL, 'provider', ${JSON.stringify(payload)}, '{}', 2
        )
      `;

        yield* runMigrations();

        const [row] = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM orchestration_v2_projection_turn_items
        WHERE turn_item_id = 'item-read'
      `;
        const source = JSON.parse(row!.payload_json).output.content[0].source;
        assert.isUndefined(source.data);
        assert.strictEqual(source.sizeBytes, 3072);
        const [event] = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM orchestration_events WHERE event_id = 'event-read'
      `;
        assert.deepStrictEqual(JSON.parse(event!.payload_json), JSON.parse(row!.payload_json));
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});

it.effect("registers every migration file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(import.meta.dirname, "Migrations");
    const files = (yield* fs.readDirectory(dir)).flatMap((name) => {
      const match = /^(\d+)_(\w+)\.ts$/.exec(name);
      return match ? [[Number(match[1]), match[2]] as const] : [];
    });
    assert.deepStrictEqual(
      files.toSorted(([a], [b]) => a - b),
      migrationManifest,
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
