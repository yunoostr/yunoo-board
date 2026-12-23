import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The draft lives on the automation; each published version is a row that never changes.
  yield* sql`
    CREATE TABLE automations (
      automation_id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      published_version INTEGER,
      draft_json TEXT NOT NULL,
      draft_revision INTEGER NOT NULL DEFAULT 0,
      draft_updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE automation_versions (
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      graph_json TEXT NOT NULL,
      published_at TEXT NOT NULL,
      PRIMARY KEY (automation_id, version)
    ) WITHOUT ROWID
  `;
});
