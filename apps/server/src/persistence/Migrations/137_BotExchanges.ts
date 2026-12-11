import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE bot_exchanges (
      exchange_id TEXT PRIMARY KEY NOT NULL,
      message_limit INTEGER NOT NULL,
      stopped_at TEXT
    ) WITHOUT ROWID
  `;
});
