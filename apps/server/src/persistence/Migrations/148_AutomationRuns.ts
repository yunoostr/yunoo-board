import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // When an automation's time or interval is next due, for the trigger as `trigger_json` says it.
  yield* sql`
    CREATE TABLE automation_schedules (
      automation_id TEXT PRIMARY KEY NOT NULL
        REFERENCES automations(automation_id) ON DELETE CASCADE,
      trigger_json TEXT NOT NULL,
      next_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  // Starts that did not happen, one row for a streak of the same kind and reason.
  yield* sql`
    CREATE TABLE automation_events (
      event_id INTEGER PRIMARY KEY AUTOINCREMENT,
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      reason TEXT NOT NULL,
      first_at TEXT NOT NULL,
      last_at TEXT NOT NULL,
      count INTEGER NOT NULL
    )
  `;
  yield* sql`CREATE INDEX automation_events_automation ON automation_events (automation_id, event_id)`;
  // What a run tells the owner or asks them, one row per step of a run.
  yield* sql`
    CREATE TABLE automation_inbox (
      item_id TEXT PRIMARY KEY NOT NULL,
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      run_id TEXT NOT NULL,
      step TEXT NOT NULL,
      kind TEXT NOT NULL,
      body_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      done_at TEXT,
      outcome TEXT
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX automation_inbox_run ON automation_inbox (run_id)`;
  // When a run's wait ends: a moment kept here, since the engine starts its own timers over.
  yield* sql`
    CREATE TABLE automation_wakes (
      run_id TEXT NOT NULL,
      step TEXT NOT NULL,
      wake_at TEXT NOT NULL,
      PRIMARY KEY (run_id, step)
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX automation_wakes_at ON automation_wakes (wake_at)`;
  yield* sql`CREATE INDEX automation_inbox_created ON automation_inbox (created_at)`;
});
