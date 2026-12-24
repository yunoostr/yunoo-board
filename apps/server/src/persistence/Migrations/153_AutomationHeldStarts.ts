import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // When it was last turned back on: the starts an hour counts for a bot step are those since.
  yield* sql`ALTER TABLE automations ADD COLUMN starts_counted_from TEXT`;
  // A start that came while a bot step's automation was paused for starting too often: kept
  // until it is turned back on, which starts it, or the person drops it.
  yield* sql`
    CREATE TABLE automation_held_starts (
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      start_key TEXT NOT NULL,
      trigger_json TEXT NOT NULL,
      held_at TEXT NOT NULL,
      PRIMARY KEY (automation_id, start_key)
    ) WITHOUT ROWID
  `;
});
