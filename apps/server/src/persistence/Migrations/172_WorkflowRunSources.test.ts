import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("172_WorkflowRunSources", (it) => {
  it.effect("keeps the runs there are, with nothing said of who started them", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 171 });
      yield* sql`
        INSERT INTO workflow_runs (run_id, workflow, version, engine_tag, idempotency_key, title,
          status, input_json, started_at, updated_at)
        VALUES ('run', 'review', 1, 'tag', 'key', 'Title', 'running', '{}',
          '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
      `;
      const runs = sql`SELECT * FROM workflow_runs`;
      const before = yield* runs;
      yield* runMigrations({ toMigrationInclusive: 172 });
      assert.deepStrictEqual(
        yield* runs,
        before.map((run) => ({ ...run, started_by: null })),
      );
      assert.deepStrictEqual(yield* sql`SELECT * FROM workflow_run_feeds`, []);
    }),
  );
});
