import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Why a step failed and why a start did not happen, as data the app writes a sentence from.
  yield* sql`ALTER TABLE workflow_steps ADD COLUMN failure_json TEXT`;
  yield* sql`ALTER TABLE automation_events ADD COLUMN about_json TEXT`;
  // One automation's runs, latest first, a page at a time.
  yield* sql`CREATE INDEX workflow_runs_history ON workflow_runs (workflow, started_at, run_id)`;
  // Cut before any secret was masked; the lists make each again as they show it.
  yield* sql`DELETE FROM workflow_run_result_previews`;
});
