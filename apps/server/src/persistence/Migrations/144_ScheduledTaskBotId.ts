import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Nullable without a default: existing tasks have no bot, and an older server ignores the column.
  // No foreign key, since bots live in folders, not in this database.
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN bot_id TEXT`;
});
