import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("174_AppHistory", (it) => {
  it.effect("keeps the calls there are, and cuts nothing", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 173 });
      for (const [id, label, result] of [
        ["one", "facture", "ok"],
        ["two", null, "refused"],
      ] as const) {
        yield* sql`
          INSERT INTO app_calls (call_id, started_at, finished_at, bot_id, thread_id, app,
            account_id, tool, kind, label, result)
          VALUES (${id}, '2026-12-01T00:00:00.000Z', NULL, 'hugo', 'thread', 'gmail', 'ca_1',
            'GMAIL_FETCH_EMAILS', 'read', ${label}, ${result})
        `;
      }
      const calls = sql`SELECT * FROM app_calls ORDER BY call_id`;
      const before = yield* calls;
      yield* runMigrations({ toMigrationInclusive: 174 });
      assert.deepStrictEqual(
        yield* calls,
        before.map((call) => ({
          ...call,
          ...(call.result === "refused" ? { tool: null, kind: null } : {}),
          bot_name: null,
          asked_by: null,
          asked_by_name: null,
          tool_title: null,
          label_kind: call.label === null ? null : "search",
          reason: null,
          times: 1,
          erased: 0,
        })),
      );
      assert.deepStrictEqual(yield* sql`SELECT * FROM apps_cut`, []);
    }),
  );
});
