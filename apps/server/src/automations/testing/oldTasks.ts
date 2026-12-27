// Scheduled tasks as a Yunoo that had no automation for them left them in the database.
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export type OldTask = Readonly<Record<string, string | number | null>> & {
  readonly task_id: string;
};

export const OLD_TASK = {
  title: "Rapport",
  prompt: "Fais le rapport",
  enabled: 1,
  schedule_json: '{"type":"interval","everyMs":3600000}',
  project_id: "project-1",
  thread_id: null,
  thread_mode: "continue",
  bot_id: null,
  workspace_strategy_json: '{"type":"root"}',
  model_selection_json: '{"instanceId":"codex","model":"gpt-5.4"}',
  runtime_mode: "full-access",
  interaction_mode: "default",
  created_by: "user",
  creation_source: "web",
  created_at: "2026-01-01T08:00:00.000Z",
  updated_at: "2026-01-01T08:00:00.000Z",
  next_run_at: null,
  last_run_at: null,
  last_run_status: "never",
  last_run_error: null,
  run_count: 0,
  last_run_webhook_delivery_id: null,
  pending_outcome_thread_id: null,
  pending_outcome_message_id: null,
  webhook_token: null,
  webhook_secret: null,
};

/** Writes the row as that Yunoo did. */
export const oldTask = Effect.fnUntraced(function* (row: OldTask) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO scheduled_tasks ${sql.insert({ ...OLD_TASK, ...row })}`;
});

/** Changes the row as that Yunoo did, once it was started again. */
export const oldChange = Effect.fnUntraced(function* (
  taskId: string,
  change: Readonly<Record<string, string | number | null>>,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE scheduled_tasks SET ${sql.update(change)} WHERE task_id = ${taskId}`;
});

export const oldRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Readonly<Record<string, string | number | null>>>`
    SELECT * FROM scheduled_tasks ORDER BY task_id
  `;
});
