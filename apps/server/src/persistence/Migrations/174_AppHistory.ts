import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The trace of app calls becomes a history a person reads. Made again rather than altered: what
  // a refused call was about may not be known, so app, account, tool and kind can be null, and a
  // call cut short is `unsure`. Still no arguments and no answer: at most a short label.
  yield* sql`
    CREATE TABLE app_calls_new (
      call_id TEXT PRIMARY KEY NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      bot_id TEXT NOT NULL,
      -- The bot's name then: it may be renamed, or deleted and another made under its id.
      bot_name TEXT,
      -- The bot that asked for the call, only when the server knows it for certain.
      asked_by TEXT,
      asked_by_name TEXT,
      thread_id TEXT NOT NULL,
      app TEXT,
      account_id TEXT,
      tool TEXT,
      tool_title TEXT,
      kind TEXT CHECK (kind IS NULL OR kind IN ('read', 'write')),
      label_kind TEXT,
      label TEXT CHECK (label IS NULL OR length(label) <= 120),
      result TEXT NOT NULL CHECK (result IN ('pending', 'ok', 'refused', 'failed', 'unsure')),
      reason TEXT,
      -- How many times the same refused call was made again within the hour.
      times INTEGER NOT NULL DEFAULT 1,
      -- Out of the history, its words erased: only which thread used which account, and when.
      erased INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID
  `;
  yield* sql`
    INSERT INTO app_calls_new (call_id, started_at, finished_at, bot_id, thread_id, app,
      account_id, tool, kind, label_kind, label, result)
    SELECT call_id, started_at, finished_at, bot_id, thread_id, app, account_id,
      -- A refused call kept the tool as the bot named it, and a name it made up can hold anything.
      CASE WHEN result = 'refused' THEN NULL ELSE tool END,
      CASE WHEN result = 'refused' THEN NULL ELSE kind END,
      CASE WHEN label IS NULL THEN NULL ELSE 'search' END, label, result
    FROM app_calls
  `;
  yield* sql`DROP TABLE app_calls`;
  yield* sql`ALTER TABLE app_calls_new RENAME TO app_calls`;
  yield* sql`CREATE INDEX app_calls_started ON app_calls (started_at)`;
  yield* sql`CREATE INDEX app_calls_bot ON app_calls (bot_id, started_at)`;
  yield* sql`CREATE INDEX app_calls_app ON app_calls (app, started_at)`;
  // One row while the person has cut every app. The bots' rights stay as they are beside it.
  yield* sql`
    CREATE TABLE apps_cut (
      id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
      cut_at TEXT NOT NULL
    )
  `;
});
