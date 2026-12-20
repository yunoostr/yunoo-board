import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { messagePreviewHead } from "../../orchestration-v2/messageSearchIndex.ts";
import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));
const at = "2026-12-20T00:00:00.000Z";

layer("147_ProjectionMessagePreviewText", (it) => {
  it.effect("fills the preview of every settled message already stored", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 146 });
      const long = `${"🙂é".repeat(400)} tail`;
      const messages = [
        { id: "plain", text: "Done.", searchText: null, streaming: 0 },
        { id: "long", text: long, searchText: null, streaming: 0 },
        {
          id: "quote",
          text: "[raw link](t3-citation://x) ok",
          searchText: "words ok",
          streaming: 0,
        },
        { id: "streaming", text: "Still typing", searchText: null, streaming: 1 },
      ];
      for (const message of messages) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_messages (
            message_id, thread_id, role, streaming, created_at, updated_at, payload_json, search_text
          ) VALUES (
            ${message.id}, 'thread-1', 'assistant', ${message.streaming}, ${at}, ${at},
            ${JSON.stringify({ id: message.id, text: message.text })}, ${message.searchText}
          )
        `;
      }

      yield* runMigrations({ toMigrationInclusive: 147 });

      const rows = yield* sql<{
        readonly message_id: string;
        readonly preview_text: string | null;
      }>`
        SELECT message_id, preview_text FROM orchestration_v2_projection_messages ORDER BY message_id
      `;
      assert.deepStrictEqual(rows, [
        { message_id: "long", preview_text: messagePreviewHead(long) },
        { message_id: "plain", preview_text: "Done." },
        { message_id: "quote", preview_text: "words ok" },
        { message_id: "streaming", preview_text: null },
      ]);
      assert.strictEqual(Array.from(messagePreviewHead(long)).length, 500);
    }),
  );
});
