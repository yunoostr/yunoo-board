import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE bot_messages ADD COLUMN chain_id TEXT NOT NULL DEFAULT ''`;
  yield* sql`ALTER TABLE bot_messages ADD COLUMN chain_depth INTEGER NOT NULL DEFAULT 0`;
  yield* sql`UPDATE bot_messages SET chain_id = exchange_id`;
  yield* sql`CREATE INDEX bot_messages_chain_id ON bot_messages (chain_id)`;
  yield* sql`
    CREATE TABLE bot_chains (
      chain_id TEXT PRIMARY KEY NOT NULL,
      message_limit INTEGER NOT NULL,
      stopped_at TEXT
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE bot_chain_tasks (
      thread_id TEXT PRIMARY KEY NOT NULL,
      chain_id TEXT NOT NULL,
      depth INTEGER NOT NULL
    ) WITHOUT ROWID
  `;
});
