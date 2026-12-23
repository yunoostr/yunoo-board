import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // When an automation was paused, for the list to say so; null while it is on.
  yield* sql`ALTER TABLE automations ADD COLUMN paused_at TEXT`;
});
