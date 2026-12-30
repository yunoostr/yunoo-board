import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // For the other servers that hold a part of the space, and were away when it was deleted here.
  yield* sql`
    CREATE TABLE deleted_spaces (
      space_id TEXT PRIMARY KEY NOT NULL,
      deleted_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
});
