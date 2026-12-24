import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // 'starts' while an automation is paused for starting too often: the calls that come wait for
  // it. Null when a person paused it, which refuses them.
  yield* sql`ALTER TABLE automations ADD COLUMN paused_by TEXT`;
});
