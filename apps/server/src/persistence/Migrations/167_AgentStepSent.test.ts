import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("167_AgentStepSent", (it) => {
  it.effect("keeps the steps there are, with no start noted for them", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 166 });
      yield* sql`
        INSERT INTO workflow_steps (
          run_id, name, kind, status, attempts, started_at, environment_id, turn_id
        ) VALUES (
          'run-1', 'write', 'agent', 'running', 1, '2026-12-01T00:00:00.000Z', 'env-b', 'workflow:k'
        )
      `;
      const steps = sql`SELECT * FROM workflow_steps`;
      const before = yield* steps;
      yield* runMigrations({ toMigrationInclusive: 167 });
      assert.deepStrictEqual(
        yield* steps,
        before.map((row) => ({ ...row, sent_json: null })),
      );
    }),
  );
});
