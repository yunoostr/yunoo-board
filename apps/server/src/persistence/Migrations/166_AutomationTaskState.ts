import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * All a scheduled task has beside its graph, once an automation holds it: how its last run went,
 * the turn that run waits on, and its webhook address and key. `scheduled_tasks` is a copy from
 * now on, for one version, so an earlier Yunoo finds its tasks; `mirrored_json` is the copy as it
 * was last written, which tells what that earlier one changed.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN updated_at TEXT`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN last_run_at TEXT`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN last_run_status TEXT NOT NULL DEFAULT 'never'`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN last_run_error TEXT`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN run_count INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN last_run_webhook_delivery_id TEXT`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN pending_outcome_thread_id TEXT`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN pending_outcome_message_id TEXT`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN webhook_token TEXT`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN webhook_secret TEXT`;
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN mirrored_json TEXT`;
  // When an earlier Yunoo last ran the task: what was started before and not sent never is.
  yield* sql`ALTER TABLE automation_tasks ADD COLUMN taken_at TEXT`;
});
