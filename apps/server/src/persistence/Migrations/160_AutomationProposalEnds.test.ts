import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("160_AutomationProposalEnds", (it) => {
  it.effect("keeps the proposals there are, with no name to compare theirs to", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 159 });
      const now = "2026-12-26T09:00:00.000Z";
      yield* sql`
        INSERT INTO automations (
          automation_id, name, draft_json, draft_updated_at, created_at, updated_at
        ) VALUES ('one', 'Tri', '{}', ${now}, ${now}, ${now})
      `;
      yield* sql`
        INSERT INTO automation_proposals (
          proposal_id, automation_id, bot_id, thread_id, name, graph_json, created_at, updated_at
        ) VALUES ('one', 'one', 'hugo', 'thread', 'Triage', '{}', ${now}, ${now})
      `;
      const before = yield* sql`SELECT * FROM automation_proposals`;
      yield* runMigrations({ toMigrationInclusive: 160 });
      assert.deepStrictEqual(yield* sql`SELECT * FROM automation_proposals`, [
        { ...before[0], base_name: null },
      ]);
      assert.deepStrictEqual(yield* sql`SELECT * FROM automation_proposal_ends`, []);
    }),
  );
});
