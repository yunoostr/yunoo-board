import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Each issue as an automation last saw it, so a change is one it was not seen with before.
  yield* sql`
    CREATE TABLE automation_issues_seen (
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      state TEXT NOT NULL,
      labels_json TEXT NOT NULL,
      assignees_json TEXT NOT NULL,
      PRIMARY KEY (automation_id, url)
    ) WITHOUT ROWID
  `;
  // Why an automation cannot read what it watches, and from when, until it can again.
  yield* sql`
    CREATE TABLE automation_failures (
      automation_id TEXT PRIMARY KEY NOT NULL
        REFERENCES automations(automation_id) ON DELETE CASCADE,
      failure TEXT NOT NULL,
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
