import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Kept beside the address and not in the graph, which bots propose: only the owner opens one, or
  // agrees that its calls need no signature.
  yield* sql`ALTER TABLE automation_hooks ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE automation_hooks ADD COLUMN allows_unsigned INTEGER NOT NULL DEFAULT 0`;
});
