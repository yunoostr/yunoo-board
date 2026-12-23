import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Since when an automation that starts on new issues or pull requests looks at them. Gone while
  // it is off, so what comes in meanwhile starts nothing once it is back.
  yield* sql`
    CREATE TABLE automation_watches (
      automation_id TEXT PRIMARY KEY NOT NULL
        REFERENCES automations(automation_id) ON DELETE CASCADE,
      since TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  // What runs created, which starts no automation. Kept once the automation is gone: the item is
  // still there.
  yield* sql`
    CREATE TABLE automation_created (
      url TEXT PRIMARY KEY NOT NULL,
      automation_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
});
