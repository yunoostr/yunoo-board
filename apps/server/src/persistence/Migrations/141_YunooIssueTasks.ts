import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Every key a project ever used, so an old identifier never names another project's issue.
  yield* sql`
    CREATE TABLE yunoo_issue_project_keys (
      issue_key TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`
    INSERT INTO yunoo_issue_project_keys (issue_key, project_id)
    SELECT issue_key, project_id FROM yunoo_issue_projects
  `;
  yield* sql`
    CREATE TABLE yunoo_issue_tasks (
      issue_id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL,
      thread_id TEXT NOT NULL UNIQUE,
      stage TEXT NOT NULL,
      round INTEGER NOT NULL,
      round_started_at TEXT NOT NULL,
      plan TEXT,
      planned_at TEXT,
      approved_at TEXT
    ) WITHOUT ROWID
  `;
});
