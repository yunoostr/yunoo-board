import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("175_DesignVersions", (it) => {
  it.effect("adds the versions, and leaves the files there are as they were", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 174 });
      yield* sql`
        INSERT INTO design_files (file_id, project_id, format, revision, created_at, updated_at)
        VALUES ('file', 'project', 1, 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z')
      `;
      yield* sql`
        INSERT INTO design_changes (batch_id, file_id, revision, digest, actor_json, result_json,
          before_json, created_at)
        VALUES ('batch', 'file', 1, 'digest', '{"type":"owner"}', '{}', '{}',
          '2026-12-29T00:00:00.000Z')
      `;
      const stored = Effect.all([
        sql`SELECT * FROM design_files`,
        sql`SELECT * FROM design_changes`,
      ]);
      const before = yield* stored;
      yield* runMigrations({ toMigrationInclusive: 175 });
      assert.deepStrictEqual(yield* stored, before);
      assert.deepStrictEqual(yield* sql`SELECT * FROM design_versions`, []);
    }),
  );
});
