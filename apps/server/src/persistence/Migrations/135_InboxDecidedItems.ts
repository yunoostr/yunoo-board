import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE inbox_decided_items (
      item_id TEXT PRIMARY KEY NOT NULL,
      decided_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX inbox_decided_items_decided_at ON inbox_decided_items (decided_at)`;
});
