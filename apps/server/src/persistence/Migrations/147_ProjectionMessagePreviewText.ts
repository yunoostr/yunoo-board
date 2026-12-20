import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Thread rows preview their latest message; reading that head from the payload parsed the
  // whole message JSON on every shell read. The store now writes it with each settled message.
  yield* sql`ALTER TABLE orchestration_v2_projection_messages ADD COLUMN preview_text TEXT`;
  yield* sql`
    UPDATE orchestration_v2_projection_messages
    SET preview_text = substr(COALESCE(search_text, json_extract(payload_json, '$.text')), 1, 500)
    WHERE streaming = 0 AND json_valid(payload_json)
  `;
  // Covers the row query's read: preview_text sits after payload_json, so reading it from the
  // table walks every overflow page of a long message.
  yield* sql`
    CREATE INDEX orchestration_v2_projection_messages_preview_idx
    ON orchestration_v2_projection_messages(message_id, role, updated_at, preview_text)
  `;
});
