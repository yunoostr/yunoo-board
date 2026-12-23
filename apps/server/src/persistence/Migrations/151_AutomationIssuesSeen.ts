import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The issues that already match what an automation that watches changes waits for: one that
  // comes to match and is not among them is a change. With whether that first list was whole.
  yield* sql`
    CREATE TABLE automation_matching (
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      PRIMARY KEY (automation_id, url)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE automation_baselines (
      automation_id TEXT PRIMARY KEY NOT NULL
        REFERENCES automations(automation_id) ON DELETE CASCADE,
      complete INTEGER NOT NULL,
      at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  // What automations change on issues, noted before they change it, for the whole server: a
  // change an automation made starts none. Gone once the issue is seen without it again.
  yield* sql`
    CREATE TABLE automation_changes (
      url TEXT NOT NULL,
      field TEXT NOT NULL,
      value TEXT NOT NULL,
      noted_at TEXT NOT NULL,
      PRIMARY KEY (url, field, value)
    ) WITHOUT ROWID
  `;
  // Why an automation cannot read what it watches, through which account, and from when.
  yield* sql`
    CREATE TABLE automation_failures (
      automation_id TEXT PRIMARY KEY NOT NULL
        REFERENCES automations(automation_id) ON DELETE CASCADE,
      failure TEXT NOT NULL,
      account TEXT NOT NULL,
      failing_since TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  // What a workflow created, a TypeScript one an automation started included: it starts no
  // automation either. Kept a while, then let go.
  yield* sql`
    CREATE TABLE automation_made (
      url TEXT PRIMARY KEY NOT NULL,
      made_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  // The tracker's date of the item an intent noted, for when that item is gone; and when the
  // step last tried to write, so an old try hides nothing new.
  yield* sql`ALTER TABLE automation_intents ADD COLUMN after_at TEXT`;
  yield* sql`ALTER TABLE automation_intents ADD COLUMN attempted_at TEXT`;
});
