import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Whether a person lets this server run the code in its workflows folder. One row, or none until
// the server has taken over what the setting of before said.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE workflow_files_consent (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      is_allowed INTEGER NOT NULL,
      -- The folder or file it is about: another one is asked about again.
      target TEXT NOT NULL,
      -- 'setting' when taken over from the setting of before, 'person' when given on the page.
      source TEXT NOT NULL,
      decided_at TEXT NOT NULL
    )
  `;
});
