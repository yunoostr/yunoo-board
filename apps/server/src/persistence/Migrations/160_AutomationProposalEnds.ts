import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The automation's name when the bot gave it another: once the owner renames it, theirs stays.
  // Null on a proposal from before this, whose new name is then left out.
  yield* sql`ALTER TABLE automation_proposals ADD COLUMN base_name TEXT`;
  // How the last proposal for an automation, or for a new one, ended.
  yield* sql`
    CREATE TABLE automation_proposal_ends (
      proposal_id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      outcome TEXT NOT NULL,
      -- What it was, so that asking twice for the same is answered twice the same.
      stamp TEXT,
      ended_at TEXT NOT NULL
    )
  `;
});
