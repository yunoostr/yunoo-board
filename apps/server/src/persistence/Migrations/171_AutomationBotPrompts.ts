import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The prompts of scheduled tasks that a bot wrote, and which bot. A row says it of the text, in
 * whatever version or draft it stands: neither another edit nor taking the bot off the task
 * changes who wrote it.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE automation_bot_prompts (
      automation_id TEXT NOT NULL REFERENCES automations(automation_id) ON DELETE CASCADE,
      prompt TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      PRIMARY KEY (automation_id, prompt)
    ) WITHOUT ROWID
  `;
  // Nothing says who wrote those there are: what a bot was to send counts as that bot's.
  yield* sql`
    INSERT OR IGNORE INTO automation_bot_prompts (automation_id, prompt, bot_id)
    SELECT g.automation_id, json_extract(step.value, '$.prompt'), json_extract(step.value, '$.bot')
    FROM (
      SELECT automation_id, graph_json AS graph FROM automation_versions
      UNION ALL
      SELECT automation_id, draft_json AS graph FROM automations
    ) AS g
      JOIN automation_tasks AS t ON t.automation_id = g.automation_id,
      json_each(CASE WHEN json_valid(g.graph) THEN g.graph ELSE '{}' END, '$.steps') AS step
    WHERE json_extract(step.value, '$.type') = 'prompt'
      AND json_type(step.value, '$.prompt') = 'text'
      AND json_type(step.value, '$.bot') = 'text'
  `;
});
