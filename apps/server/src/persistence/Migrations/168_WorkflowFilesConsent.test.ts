import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("168_WorkflowFilesConsent", (it) => {
  it.effect("starts with nothing decided and holds one decision at most", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 168 });
      const decided = sql`SELECT is_allowed FROM workflow_files_consent`;
      assert.deepStrictEqual(yield* decided, []);
      const insert = (id: number) => sql`
        INSERT INTO workflow_files_consent (id, is_allowed, target, source, decided_at)
        VALUES (${id}, 1, '/home/user/workflows', 'person', '2026-12-28T00:00:00.000Z')
      `;
      yield* insert(1);
      yield* Effect.flip(insert(2));
      assert.deepStrictEqual(yield* decided, [{ is_allowed: 1 }]);
    }),
  );
});
