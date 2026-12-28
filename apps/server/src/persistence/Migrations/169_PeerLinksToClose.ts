import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Accesses to linked environments that a newer link replaced, until the environment has ended
  // them. The token stays in the server secret store under `secret_name` meanwhile.
  yield* sql`
    CREATE TABLE peer_links_to_close (
      secret_name TEXT PRIMARY KEY,
      environment_id TEXT NOT NULL,
      urls_json TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
  `;
});
