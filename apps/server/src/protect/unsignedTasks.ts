import type { BotProtectionState } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

type UnsignedTask = NonNullable<BotProtectionState["unsignedTasks"]>[number];

/**
 * The scheduled tasks that count as the owner's though a bot may have written them: an agent made
 * them before migration 171 noted who writes prompts, and neither a bot nor its thread is left on
 * them. A one-time task whose time is over can't run again.
 */
export const unsignedTasks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<UnsignedTask>`
    SELECT DISTINCT a.automation_id AS "id", a.name AS "name"
    FROM automation_tasks AS t
      JOIN automations AS a ON a.automation_id = t.automation_id
      JOIN automation_versions AS v
        ON v.automation_id = a.automation_id AND v.version = a.published_version
      LEFT JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = t.thread_id,
      json_each(v.graph_json, '$.steps') AS step
    WHERE t.created_by = 'agent'
      AND datetime(a.created_at) < (
        SELECT datetime(created_at) FROM effect_sql_migrations WHERE migration_id = 171
      )
      AND json_extract(step.value, '$.type') = 'prompt'
      AND json_extract(step.value, '$.bot') IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM automation_bot_prompts AS written
        WHERE written.automation_id = a.automation_id
          AND written.prompt = json_extract(step.value, '$.prompt')
      )
      AND json_extract(thread.payload_json, '$.botId') IS NULL
      AND json_extract(thread.payload_json, '$.originBot') IS NULL
      AND NOT (
        a.enabled = 0
        AND json_extract(v.graph_json, '$.trigger.schedule.type') = 'once'
        AND datetime(json_extract(v.graph_json, '$.trigger.schedule.runAt')) < datetime('now')
      )
    ORDER BY a.name, a.automation_id
  `;
});
