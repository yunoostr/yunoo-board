import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // One row per connected Linear account: `account_key` is its id, or '' for the first account.
  // `cursor` is the newest `updatedAt` read, where the next read by difference starts.
  yield* sql`
    CREATE TABLE linear_workspaces (
      account_key TEXT PRIMARY KEY NOT NULL,
      workspace_json TEXT NOT NULL,
      cursor TEXT,
      synced_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE linear_workspace_issues (
      account_key TEXT NOT NULL,
      issue_id TEXT NOT NULL,
      issue_json TEXT NOT NULL,
      PRIMARY KEY (account_key, issue_id)
    ) WITHOUT ROWID
  `;
});
