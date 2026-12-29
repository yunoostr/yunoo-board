import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Where what a run was started with comes from. NULL is a run from before this was kept, or a
  // start that did not say.
  yield* sql`ALTER TABLE workflow_runs ADD COLUMN started_by TEXT`;
  // Where what it was given since comes from: signals, and what its steps read of other runs.
  yield* sql`
    CREATE TABLE workflow_run_feeds (
      run_id TEXT NOT NULL,
      source TEXT NOT NULL,
      PRIMARY KEY (run_id, source)
    ) WITHOUT ROWID
  `;
});
