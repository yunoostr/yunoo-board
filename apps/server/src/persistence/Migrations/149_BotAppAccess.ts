import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // What each bot may do on each Composio account. Kept here, never in the bot's folder, which the
  // bot can write. A row applies only to the bot created at `bot_created_at`, so a bot deleted and
  // made again under the same name starts with nothing.
  yield* sql`
    CREATE TABLE bot_app_access (
      bot_id TEXT NOT NULL,
      bot_created_at TEXT NOT NULL,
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
