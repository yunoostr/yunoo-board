import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // What a file was at the end of a piece of work: only its name and its place in the journal.
  // The drawing itself is worked out from the file and from what `design_changes` replaced.
  yield* sql`
    CREATE TABLE design_versions (
      version_id TEXT PRIMARY KEY NOT NULL,
      file_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      series TEXT NOT NULL,
      actor_json TEXT NOT NULL,
      title TEXT,
      source_at TEXT,
      first_revision INTEGER NOT NULL,
      last_revision INTEGER NOT NULL,
      changes INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX design_versions_file_idx ON design_versions(file_id, last_revision)`;
});
