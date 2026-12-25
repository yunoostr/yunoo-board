import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // When this computer began to watch; null for a watch from before each source had its own mark.
  // Until `settled`, its sources are not known: each takes its start from this row once they are.
  yield* sql`ALTER TABLE automation_watches ADD COLUMN since TEXT`;
  yield* sql`ALTER TABLE automation_watches ADD COLUMN settled INTEGER NOT NULL DEFAULT 0`;
  // How far each source (a tracker's team or repository, a pull request repository) was read, in
  // its own time, or, until it first answers (`placed` 0), in this computer's.
  yield* sql`
    CREATE TABLE automation_watch_sources (
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      marker_at TEXT NOT NULL,
      marker_ids_json TEXT NOT NULL,
      -- What was looked at past the mark while its later pages could not be read.
      looked_json TEXT NOT NULL,
      placed INTEGER NOT NULL,
      -- For changed issues: whether all that matched at the start is known, and as of when.
      complete INTEGER NOT NULL,
      known_at TEXT NOT NULL,
      -- When it was last read to the end, noted while an automation's change waits for that.
      read_at TEXT,
      -- When the owner was told it does not answer; null once told it does again.
      down_since TEXT,
      -- How many reads in a row found the project without it.
      absent_reads INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (automation_id, source)
    ) WITHOUT ROWID
  `;
  // Where an issue that matches was read, to forget it with its source; null from before.
  yield* sql`ALTER TABLE automation_matching ADD COLUMN source TEXT`;
});
