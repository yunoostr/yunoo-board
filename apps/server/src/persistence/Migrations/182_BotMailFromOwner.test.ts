import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("182_BotMailFromOwner", (it) => {
  it.effect("keeps the mail there is, none of it from the owner", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 181 });
      yield* sql`
        INSERT INTO bot_messages (
          message_id, exchange_id, type, from_bot_id, from_thread_id, to_bot_id, to_thread_id,
          subject, body, links_json, in_reply_to, status, created_at, chain_id, chain_depth
        ) VALUES (
          'one', 'one', 'reply', 'camille', 'task', 'arthur', 'thread', 'Port?', '80', '{}',
          NULL, 'sent', '2026-12-31T09:00:00.000Z', 'one', 0
        )
      `;
      const before = yield* sql`SELECT * FROM bot_messages`;
      yield* runMigrations({ toMigrationInclusive: 182 });
      assert.deepStrictEqual(
        yield* sql`SELECT * FROM bot_messages`,
        before.map((row) => ({ ...row, from_owner: 0 })),
      );
    }),
  );
});
