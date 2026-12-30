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
  // When the picture was given or taken away. Null: this server was never told of one.
  yield* sql`ALTER TABLE spaces ADD COLUMN image_updated_at TEXT`;
  yield* sql`UPDATE spaces SET image_updated_at = updated_at WHERE image IS NOT NULL`;
});
