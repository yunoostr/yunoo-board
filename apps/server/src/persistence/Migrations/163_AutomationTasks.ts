import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The automations made of a scheduled task. A graph says when one runs and what it sends; what is
 * no setting of it is here: the id the task is known by, which can be longer than an automation's,
 * the thread it keeps, and who made it. Without its row, no graph may start or send as a task.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE automation_tasks (
      automation_id TEXT PRIMARY KEY NOT NULL
        REFERENCES automations(automation_id) ON DELETE CASCADE,
      task_id TEXT NOT NULL UNIQUE,
      -- The thread of a task that goes on in one, bound by its first run.
      thread_id TEXT,
      next_run_at TEXT,
      created_by TEXT NOT NULL,
      creation_source TEXT NOT NULL
    ) WITHOUT ROWID
  `;
});
