import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Where an automation that starts on new or changed items has read its project up to, in the
  // tracker's own time: the date of the last items read there, and their addresses at that date.
  // Gone while it is off, so what comes in meanwhile starts nothing once it is back.
  yield* sql`
    CREATE TABLE automation_watches (
      automation_id TEXT PRIMARY KEY NOT NULL
        REFERENCES automations(automation_id) ON DELETE CASCADE,
      marker_at TEXT NOT NULL,
      marker_ids_json TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  // What a step is about to write, noted before it writes: its text, and the last item the
  // tracker had before. Once written, the item is claimed, by one step only. A created item,
  // claimed or about to be, starts no automation; the row stays once the automation is gone.
  yield* sql`
    CREATE TABLE automation_intents (
      run_id TEXT NOT NULL,
      step TEXT NOT NULL,
      automation_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      target TEXT NOT NULL,
      body TEXT NOT NULL,
      after TEXT,
      tries INTEGER NOT NULL DEFAULT 0,
      claimed TEXT UNIQUE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (run_id, step)
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX automation_intents_target ON automation_intents (kind, target)`;
});
