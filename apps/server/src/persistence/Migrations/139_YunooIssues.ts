import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE yunoo_issue_projects (
      project_id TEXT PRIMARY KEY NOT NULL,
      issue_key TEXT NOT NULL UNIQUE,
      last_number INTEGER NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE yunoo_issues (
      issue_id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL,
      priority TEXT NOT NULL,
      assignee_json TEXT NOT NULL,
      labels_json TEXT NOT NULL,
      created_by_json TEXT NOT NULL,
      pull_request_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (project_id, number)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE yunoo_issue_entries (
      entry_id TEXT PRIMARY KEY NOT NULL,
      issue_id TEXT NOT NULL,
      actor_json TEXT NOT NULL,
      body TEXT,
      change_json TEXT,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX yunoo_issue_entries_issue_id ON yunoo_issue_entries (issue_id, created_at)`;
});
