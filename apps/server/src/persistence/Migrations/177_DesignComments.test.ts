import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("177_DesignComments", (it) => {
  it.effect("adds what bots did about comments, and leaves the files as they were", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 175 });
      yield* sql`
        INSERT INTO design_files (file_id, project_id, format, revision, created_at, updated_at)
        VALUES ('file', 'project', 1, 1, '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z')
      `;
      const before = yield* sql`SELECT * FROM design_files`;
      yield* runMigrations({ toMigrationInclusive: 177 });
      assert.deepStrictEqual(yield* sql`SELECT * FROM design_files`, before);
      assert.deepStrictEqual(yield* sql`SELECT * FROM design_commented`, []);
      assert.deepStrictEqual(yield* sql`SELECT * FROM design_comment_changes`, []);
    }),
  );
});
