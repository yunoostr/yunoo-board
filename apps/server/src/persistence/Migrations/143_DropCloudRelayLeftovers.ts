import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`DROP TABLE IF EXISTS scheduled_task_webhook_relay_deliveries`;
  // Cloud relay device approvals were never spendable; delete them so no query has to skip them.
  yield* sql`DELETE FROM auth_pairing_links WHERE requires_connect_approval = 1`;
});
