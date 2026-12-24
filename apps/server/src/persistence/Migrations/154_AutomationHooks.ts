import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // An automation's address, its signing key and the call kept as its example: apart from the
  // graph, which clients and bots read. `hook_id` is what the address names, not always the
  // automation's own id.
  yield* sql`
    CREATE TABLE automation_hooks (
      automation_id TEXT PRIMARY KEY NOT NULL
        REFERENCES automations(automation_id) ON DELETE CASCADE,
      hook_id TEXT NOT NULL UNIQUE,
      token TEXT NOT NULL,
      signing_key TEXT,
      example_json TEXT
    ) WITHOUT ROWID
  `;
  // The calls received, by a digest of what tells one from another, until they count as new
  // again. The start key is written before the start: a call sent again after a start that did
  // not go through takes the same key, so it starts once.
  yield* sql`
    CREATE TABLE automation_hook_calls (
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      call_key TEXT NOT NULL,
      start_key TEXT NOT NULL,
      started INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (automation_id, call_key)
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX automation_hook_calls_expiry ON automation_hook_calls (expires_at)`;
});
