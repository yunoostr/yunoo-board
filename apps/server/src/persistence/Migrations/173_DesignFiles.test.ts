import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("173_DesignFiles", (it) => {
  it.effect("adds the design tables next to the runs there are", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 172 });
      yield* sql`
        INSERT INTO workflow_runs (run_id, workflow, version, engine_tag, idempotency_key, title,
          status, input_json, started_at, updated_at)
        VALUES ('run', 'review', 1, 'tag', 'key', 'Title', 'running', '{}',
          '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
      `;
      const before = yield* sql`SELECT * FROM workflow_runs`;
      yield* runMigrations({ toMigrationInclusive: 173 });
      assert.deepStrictEqual(yield* sql`SELECT * FROM workflow_runs`, before);
      for (const table of ["design_files", "design_elements", "design_changes"]) {
        assert.deepStrictEqual(yield* sql`SELECT * FROM ${sql(table)}`, []);
      }
      // A file belongs to a project or to a thread, never to both.
      const both = yield* sql`
        INSERT INTO design_files (file_id, project_id, thread_id, format, revision, created_at,
          updated_at)
        VALUES ('file', 'project', 'thread', 1, 0, '', '')
      `.pipe(Effect.flip);
      assert.equal(both._tag, "SqlError");
    }),
  );
});
