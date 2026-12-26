import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // What a bot prepares, apart from the owner's draft. `proposal_id` is the automation's id, or
  // for a new one the id it takes once applied: until then there is no automation.
  yield* sql`
    CREATE TABLE automation_proposals (
      proposal_id TEXT PRIMARY KEY NOT NULL,
      automation_id TEXT UNIQUE REFERENCES automations(automation_id) ON DELETE CASCADE,
      bot_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      name TEXT NOT NULL,
      graph_json TEXT NOT NULL,
      message TEXT,
      -- The owner's draft and version it was started from: once either moves, it is stale.
      base_revision INTEGER,
      base_version INTEGER,
      last_try_json TEXT,
      tried_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX automation_proposals_bot ON automation_proposals (bot_id)`;
});
