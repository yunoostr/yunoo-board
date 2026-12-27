import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The last start an agent step sent to a linked machine: which one, over which link.
  yield* sql`ALTER TABLE workflow_steps ADD COLUMN sent_json TEXT`;
});
