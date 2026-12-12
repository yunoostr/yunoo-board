import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE bot_messages (
      message_id TEXT PRIMARY KEY NOT NULL,
      exchange_id TEXT NOT NULL,
      type TEXT NOT NULL,
      from_bot_id TEXT NOT NULL,
      from_thread_id TEXT NOT NULL,
      to_bot_id TEXT NOT NULL,
      to_thread_id TEXT,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      links_json TEXT NOT NULL,
      in_reply_to TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX bot_messages_exchange_id ON bot_messages (exchange_id)`;
  yield* sql`CREATE INDEX bot_messages_to_thread_id ON bot_messages (to_thread_id)`;
});
