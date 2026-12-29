import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("170_PeerLinksToClose", (it) => {
  it.effect("keeps the links there are, with nothing to close yet", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 169 });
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
      yield* runMigrations({ toMigrationInclusive: 170 });
      assert.deepStrictEqual(
        yield* links,
        before.map((link) => ({ ...link, made_again: 0 })),
      );
      assert.deepStrictEqual(yield* sql`SELECT * FROM peer_links_to_close`, []);
      assert.deepStrictEqual(yield* sql`SELECT * FROM link_requests_before_key`, []);
    }),
  );
});
