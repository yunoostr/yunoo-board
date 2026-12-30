import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The name of its file in the server's `space-images` folder. Null: its icon on its color.
  yield* sql`ALTER TABLE spaces ADD COLUMN image TEXT`;
});
