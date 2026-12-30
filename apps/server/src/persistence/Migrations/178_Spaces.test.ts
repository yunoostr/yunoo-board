import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));
const AT = "2026-12-29T00:00:00.000Z";

layer("178_Spaces", (it) => {
  it.effect("puts all there is in one space, once, and leaves the automations as they were", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 177 });
      yield* sql`
        INSERT INTO automations (
          automation_id, name, draft_json, draft_updated_at, created_at, updated_at
        ) VALUES ('kiln', 'Kiln report', '{}', ${AT}, ${AT}, ${AT})
      `;
      const before = yield* sql`SELECT * FROM automations`;

      const state = Effect.all([
        sql`SELECT * FROM spaces`,
        sql`SELECT * FROM space_bots`,
        sql`SELECT * FROM automations`,
      ]);
      yield* runMigrations({ toMigrationInclusive: 178 });
      const first = yield* state;
      assert.deepStrictEqual(
        first[2],
        before.map((row) => ({ ...row, space_id: null })),
      );
      assert.deepStrictEqual(first[1], []);
      assert.lengthOf(first[0], 1);
      assert.deepInclude(first[0][0], { name: null, icon: null, is_default: 1, position: 0 });

      // The next start finds the same.
      yield* runMigrations({ toMigrationInclusive: 178 });
      assert.deepStrictEqual(yield* state, first);
    }),
  );
});
