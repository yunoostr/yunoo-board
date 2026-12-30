import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The elements that one message comments, with the bot's answer. `kept_at` ends their review.
  yield* sql`
    CREATE TABLE design_commented (
      message_id TEXT NOT NULL,
      element_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      comments_json TEXT NOT NULL,
      answer TEXT,
      created_at TEXT NOT NULL,
      kept_at TEXT,
      PRIMARY KEY (message_id, element_id)
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX design_commented_file_idx ON design_commented(file_id, created_at)`;
  // Which of the journal's batches answered them. What each replaced stays in `design_changes`.
  // A kept one is no longer the review's: what comes after starts from it.
  yield* sql`
    CREATE TABLE design_comment_changes (
      batch_id TEXT PRIMARY KEY NOT NULL,
      message_id TEXT NOT NULL,
      element_id TEXT NOT NULL,
      file_id TEXT NOT NULL,
      undone_by TEXT,
      kept_at TEXT
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX design_comment_changes_file_idx ON design_comment_changes(file_id)`;
});
