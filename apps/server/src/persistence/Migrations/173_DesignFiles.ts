import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // One file per project, or per thread that has no project.
  yield* sql`
    CREATE TABLE design_files (
      file_id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT UNIQUE,
      thread_id TEXT UNIQUE,
      format INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      times_emptied INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK ((project_id IS NULL) <> (thread_id IS NULL))
    ) WITHOUT ROWID
  `;
  // An id is used once across all files, so the pages of one can join another as they are.
  yield* sql`
    CREATE TABLE design_elements (
      element_id TEXT PRIMARY KEY NOT NULL,
      file_id TEXT NOT NULL,
      parent_id TEXT,
      order_key TEXT NOT NULL,
      type TEXT NOT NULL,
      version INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      props_json TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      deleted_at TEXT,
      deleted_with TEXT
    )
  `;
  yield* sql`CREATE INDEX design_elements_file_idx ON design_elements(file_id, deleted_at)`;
  // Every batch that was applied. `before_json` is dropped once old; the rest stays with the file,
  // so a batch sent again is always known.
  yield* sql`
    CREATE TABLE design_changes (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL UNIQUE,
      file_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      digest TEXT NOT NULL,
      actor_json TEXT NOT NULL,
      result_json TEXT NOT NULL,
      before_json TEXT,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX design_changes_file_idx ON design_changes(file_id, seq)`;
  yield* sql`
    CREATE INDEX design_changes_before_idx ON design_changes(file_id, created_at)
    WHERE before_json IS NOT NULL
  `;
});
