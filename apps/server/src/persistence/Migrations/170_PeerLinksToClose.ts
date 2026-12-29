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
  // Whether the link took the place of another, whose requests may be sent again over it.
  yield* sql`
    ALTER TABLE peer_environment_links ADD COLUMN made_again INTEGER NOT NULL DEFAULT 0
  `;
  // On the linked side: the requests taken over a link session before it proved a key, which keep
  // that session's name when they are sent again after it did.
  yield* sql`
    CREATE TABLE link_requests_before_key (
      session_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      asked_at TEXT NOT NULL,
      PRIMARY KEY (session_id, request_id)
    )
  `;
});
