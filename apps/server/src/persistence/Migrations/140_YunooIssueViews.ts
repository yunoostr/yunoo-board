import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE yunoo_issue_views (
      view_id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      filters_json TEXT NOT NULL,
      display TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
});
