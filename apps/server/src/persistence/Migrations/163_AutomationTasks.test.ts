import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("163_AutomationTasks", (it) => {
  it.effect("leaves scheduled tasks as they are, and forgets a task with its automation", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 162 });
      const at = "2026-12-23T09:00:00.000Z";
      yield* sql`
        INSERT INTO scheduled_tasks (
          task_id, title, prompt, enabled, schedule_json, project_id, workspace_strategy_json,
          model_selection_json, runtime_mode, interaction_mode, created_by, creation_source,
          created_at, updated_at, next_run_at, last_run_status, run_count
        ) VALUES (
          'task-1', 'Rapport', 'Fais le rapport', 1, '{"type":"interval","everyMs":60000}',
          'project-1', '{"type":"root"}', '{"instanceId":"codex","model":"gpt-5.4"}',
          'full-access', 'default', 'user', 'web', ${at}, ${at}, ${at}, 'never', 0
        )
      `;
      const tasks = sql`SELECT * FROM scheduled_tasks`;
      const before = yield* tasks;
      yield* runMigrations({ toMigrationInclusive: 163 });
      assert.deepStrictEqual(yield* tasks, before);
      assert.deepStrictEqual(yield* sql`SELECT * FROM automation_tasks`, []);

      yield* sql`
        INSERT INTO automations (automation_id, name, draft_updated_at, created_at, updated_at, draft_json)
        VALUES ('one', 'Rapport', ${at}, ${at}, ${at}, '{}')
      `;
      const insert = (automation: string) => sql`
        INSERT INTO automation_tasks (automation_id, task_id, created_by, creation_source)
        VALUES (${automation}, 'task-1', 'user', 'web')
      `;
      yield* insert("one");
      yield* sql`
        INSERT INTO automations (automation_id, name, draft_updated_at, created_at, updated_at, draft_json)
        VALUES ('two', 'Rapport', ${at}, ${at}, ${at}, '{}')
      `;
      // One task is one automation, however often it is brought over.
      assert.strictEqual((yield* Effect.exit(insert("two")))._tag, "Failure");
      yield* sql`PRAGMA foreign_keys = ON`;
      yield* sql`DELETE FROM automations WHERE automation_id = 'one'`;
      assert.deepStrictEqual(yield* sql`SELECT * FROM automation_tasks`, []);
    }),
  );
});
