import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // ProjectionStore.getQueuedThreads walks this instead of parsing every thread's payload each
  // time a run changes. Keep the WHERE identical to that query's.
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_threads_queue_idx
    ON orchestration_v2_projection_threads(created_at)
    WHERE deleted_at IS NULL
      AND (CASE WHEN json_valid(payload_json) THEN json_type(payload_json, '$.queue.hold') END) IS NOT NULL
  `;
  // ProjectionStore.getPreparingQueueStarts asks as often, among every run ever made.
  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_runs_preparing_idx
    ON orchestration_v2_projection_runs(requested_at)
    WHERE status = 'preparing'
  `;
});
