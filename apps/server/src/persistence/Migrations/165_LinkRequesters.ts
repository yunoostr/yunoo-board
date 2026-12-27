import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Who holds a key, named after the first link session that proved it.
  yield* sql`
    CREATE TABLE link_requester_keys (
      key_thumbprint TEXT PRIMARY KEY,
      requester_id TEXT NOT NULL
    )
  `;
  // Kept past the session's end: the threads it opened still carry its id.
  yield* sql`
    CREATE TABLE link_requester_sessions (
      session_id TEXT PRIMARY KEY,
      requester_id TEXT NOT NULL,
      key_thumbprint TEXT
    )
  `;
  yield* sql`
    CREATE INDEX idx_link_requester_sessions_requester
    ON link_requester_sessions (requester_id)
  `;
  // On the linking side: what the peer named this environment once it proved its key there.
  yield* sql`ALTER TABLE peer_environment_links ADD COLUMN requester_id TEXT`;
});
