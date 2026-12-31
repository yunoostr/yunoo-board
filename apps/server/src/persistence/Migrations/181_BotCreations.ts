import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The bots that bots made, by the request each answers: the turn the owner opened, or the one a
  // restart went on with. Written before the bot exists, so the same request makes it once.
  yield* sql`
    CREATE TABLE bot_creations (
      request_run_id TEXT NOT NULL,
      name_key TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      bot_created_at TEXT NOT NULL,
      made_by TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      notes_json TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (request_run_id, name_key)
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX bot_creations_bot ON bot_creations (bot_id)`;
});
