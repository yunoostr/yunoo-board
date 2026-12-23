import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // When an automation was paused, for the list to say so; null while it is on.
  yield* sql`ALTER TABLE automations ADD COLUMN paused_at TEXT`;
  // A start that failed, tried again at each read for an hour while the items after it start.
  yield* sql`
    CREATE TABLE automation_retries (
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      start_key TEXT NOT NULL,
      url TEXT NOT NULL,
      trigger_json TEXT NOT NULL,
      failed_since TEXT NOT NULL,
      PRIMARY KEY (automation_id, start_key)
    ) WITHOUT ROWID
  `;
});
