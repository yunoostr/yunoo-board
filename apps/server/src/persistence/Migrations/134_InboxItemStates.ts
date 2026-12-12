import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE inbox_item_states (
      item_id TEXT PRIMARY KEY NOT NULL,
      read_at TEXT,
      done_at TEXT
    ) WITHOUT ROWID
  `;
});
