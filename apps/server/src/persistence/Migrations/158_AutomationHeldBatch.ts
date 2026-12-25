import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The kept starts that go together once an automation is on again: how many, up to which one,
  // and how many came through behind them as a few. Null once all it had kept went.
  yield* sql`ALTER TABLE automations ADD COLUMN held_batch_size INTEGER`;
  yield* sql`ALTER TABLE automations ADD COLUMN held_batch_until TEXT`;
  yield* sql`ALTER TABLE automations ADD COLUMN held_batch_few INTEGER`;
  // Since when its pace is counted. `starts_counted_from` moves on once all it kept went.
  yield* sql`ALTER TABLE automations ADD COLUMN turned_on_at TEXT`;
  // The starts that waited and went: which ones a person asked for by turning it back on, and
  // which went on the share of the hour kept for those when the others take the room.
  yield* sql`
    CREATE TABLE automation_released_starts (
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      start_key TEXT NOT NULL,
      held_at TEXT NOT NULL,
      made_at TEXT NOT NULL,
      catching_up INTEGER NOT NULL,
      shared INTEGER NOT NULL,
      PRIMARY KEY (automation_id, start_key)
    ) WITHOUT ROWID
  `;
});
