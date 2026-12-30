import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("176_DesignAssets", (it) => {
  it.effect("adds the kept files, and leaves the designs there are as they were", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 175 });
      yield* sql`
        INSERT INTO design_files (file_id, project_id, format, revision, created_at, updated_at)
        VALUES ('file', 'project', 1, 1, '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z')
      `;
      yield* sql`
        INSERT INTO design_elements (
          element_id, file_id, parent_id, order_key, type, version, revision, props_json, bytes
        ) VALUES ('page', 'file', NULL, 'V', 'page', 1, 1, '{}', 2)
      `;
      const stored = Effect.all([
        sql`SELECT * FROM design_files`,
        sql`SELECT * FROM design_elements`,
      ]);
      const before = yield* stored;
      yield* runMigrations({ toMigrationInclusive: 176 });
      assert.deepStrictEqual(yield* stored, before);
      assert.deepStrictEqual(yield* sql`SELECT * FROM design_assets`, []);
    }),
  );
});
