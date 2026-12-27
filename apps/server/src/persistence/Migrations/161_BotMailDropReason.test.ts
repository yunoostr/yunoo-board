import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("161_BotMailDropReason", (it) => {
  it.effect("keeps the mail there is, held messages included, with no reason", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 160 });
      for (const status of ["held", "dropped"]) {
        yield* sql`
          INSERT INTO bot_messages (
            message_id, exchange_id, type, from_bot_id, from_thread_id, to_bot_id, to_thread_id,
            subject, body, links_json, in_reply_to, status, created_at, chain_id, chain_depth
          ) VALUES (
            ${status}, 'one', 'question', 'arthur', 'thread', 'camille', NULL, 'Port?', '', '{}',
            NULL, ${status}, '2026-12-26T09:00:00.000Z', 'one', 0
          )
        `;
      }
      const before = yield* sql`SELECT * FROM bot_messages ORDER BY message_id`;
      yield* runMigrations({ toMigrationInclusive: 161 });
      assert.deepStrictEqual(
        yield* sql`SELECT * FROM bot_messages ORDER BY message_id`,
        before.map((row) => ({ ...row, drop_reason: null, released_at: null })),
      );
    }),
  );
});
