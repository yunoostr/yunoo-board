import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The kept starts that go together once an automation is on again: how many, up to which one,
  // and how many came through behind them as a few.
  yield* sql`ALTER TABLE automations ADD COLUMN held_batch_size INTEGER`;
  yield* sql`ALTER TABLE automations ADD COLUMN held_batch_until TEXT`;
  yield* sql`ALTER TABLE automations ADD COLUMN held_batch_few INTEGER`;
});
