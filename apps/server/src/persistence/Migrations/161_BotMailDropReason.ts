import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Why a message was never delivered; null for one dropped before this, and for any other status.
  yield* sql`ALTER TABLE bot_messages ADD COLUMN drop_reason TEXT`;
  // When a message an older version held for the owner was let go.
  yield* sql`ALTER TABLE bot_messages ADD COLUMN released_at TEXT`;
});
