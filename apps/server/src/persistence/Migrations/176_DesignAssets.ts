import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The images, and later the fonts, that a design may name. The bytes are on disk under
  // `file_name`, once for all the designs that hold the same file. `unused_since` is null while
  // something of the design still names the file.
  yield* sql`
    CREATE TABLE design_assets (
      file_id TEXT NOT NULL,
      asset TEXT NOT NULL,
      use TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      added_at TEXT NOT NULL,
      unused_since TEXT,
      PRIMARY KEY (file_id, asset)
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX design_assets_file_name_idx ON design_assets(file_name)`;
});
