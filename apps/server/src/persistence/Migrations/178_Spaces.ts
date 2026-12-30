import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE spaces (
      space_id TEXT PRIMARY KEY NOT NULL,
      name TEXT,
      color TEXT NOT NULL,
      icon TEXT,
      position INTEGER NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE UNIQUE INDEX spaces_default ON spaces (is_default) WHERE is_default = 1`;
  // The bots outside the default space. No foreign key to the bots, which live in folders: the row
  // of a deleted one tells where its threads are, and a new bot of that id never takes it.
  yield* sql`
    CREATE TABLE space_bots (
      bot_id TEXT PRIMARY KEY NOT NULL,
      space_id TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  // The one every bot is in at first. Its id is its own: two servers' never look like one space.
  yield* sql`
    INSERT INTO spaces (space_id, name, color, icon, position, is_default, created_at, updated_at)
    VALUES (
      lower(hex(randomblob(16))), NULL, '#c8643c', NULL, 0, 1,
      strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
  `;
  // Null, as for every automation made before: the default space.
  yield* sql`ALTER TABLE automations ADD COLUMN space_id TEXT`;
});
