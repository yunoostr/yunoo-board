import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A reply the owner wrote in place of the bot it is from.
  yield* sql`ALTER TABLE bot_messages ADD COLUMN from_owner INTEGER NOT NULL DEFAULT 0`;
});
