import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("165_LinkRequesters", (it) => {
  it.effect("keeps the links there are, none of them known by a key yet", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 164 });
      yield* sql`
        INSERT INTO peer_environment_links (
          environment_id, secret_name, label, urls_json, access, linked_at, expires_at
        ) VALUES (
          'environment-box', 'peer-link-box', 'Box', '["https://box.example"]', 'auto',
          '2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'
        )
      `;
      const links = sql`SELECT * FROM peer_environment_links`;
      const before = yield* links;
      yield* runMigrations({ toMigrationInclusive: 165 });
      assert.deepStrictEqual(
        yield* links,
        before.map((row) => ({ ...row, requester_id: null })),
      );
      assert.deepStrictEqual(yield* sql`SELECT * FROM link_requester_sessions`, []);
      assert.deepStrictEqual(yield* sql`SELECT * FROM link_requester_keys`, []);
    }),
  );
});
