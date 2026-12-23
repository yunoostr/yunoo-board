import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Each bot's current generation, held by the server alone: a bot deleted, or made again under
  // the same name, gets a new one, and nothing in the bot's folder can name an old one. The bot's
  // creation time tells a bot made again under the same name from the one the rights were for.
  yield* sql`
    CREATE TABLE bot_generations (
      bot_id TEXT PRIMARY KEY NOT NULL,
      generation TEXT NOT NULL,
      bot_created_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  // What each bot may do on each Composio account, for one generation of the bot. Kept here,
  // never in the bot's folder, which the bot can write.
  yield* sql`
    CREATE TABLE bot_app_access (
      bot_id TEXT NOT NULL REFERENCES bot_generations(bot_id) ON DELETE CASCADE,
      generation TEXT NOT NULL,
      account_id TEXT NOT NULL,
      access TEXT NOT NULL CHECK (access IN ('read', 'write')),
      granted_at TEXT NOT NULL,
      PRIMARY KEY (bot_id, account_id)
    ) WITHOUT ROWID
  `;
  // One row per call a bot makes to an app, written before the call and finished after it, so a
  // stop in the middle still leaves a trace. No arguments and no response: at most a short label.
  yield* sql`
    CREATE TABLE app_calls (
      call_id TEXT PRIMARY KEY NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      bot_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      app TEXT NOT NULL,
      account_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('read', 'write')),
      label TEXT CHECK (label IS NULL OR length(label) <= 120),
      result TEXT NOT NULL CHECK (result IN ('pending', 'ok', 'refused', 'failed'))
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX app_calls_started ON app_calls (started_at)`;
  yield* sql`CREATE INDEX app_calls_bot ON app_calls (bot_id, started_at)`;
  yield* sql`CREATE INDEX app_calls_app ON app_calls (app, started_at)`;
});
