import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("169_ThreadQueueIndex", (it) => {
  it.effect("keeps the threads of an older database as they were, none of them queued", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 168 });
      const insert = (id: string, payload: string) => sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES (
          ${id}, 'project', ${id}, 'codex', 'full-access', 'default',
          '2026-12-28T00:00:00.000Z', '2026-12-28T00:00:00.000Z', ${payload}
        )
      `;
      yield* insert("plain", '{"id":"plain"}');
      // One damaged row must not stop the server from opening the database.
      yield* insert("damaged", "{ not json");
      const threads = sql`SELECT * FROM orchestration_v2_projection_threads ORDER BY thread_id`;
      const before = yield* threads;
      yield* runMigrations({ toMigrationInclusive: 169 });
      assert.deepStrictEqual(yield* threads, before);

      yield* insert("queued", '{"id":"queued","queue":{"hold":{"type":"place"}}}');
      const queued = yield* sql<{ readonly thread_id: string }>`
        SELECT thread_id
        FROM orchestration_v2_projection_threads
        INDEXED BY orchestration_v2_projection_threads_queue_idx
        WHERE deleted_at IS NULL
          AND (CASE WHEN json_valid(payload_json) THEN json_type(payload_json, '$.queue.hold') END) IS NOT NULL
      `;
      assert.deepStrictEqual(
        queued.map((row) => row.thread_id),
        ["queued"],
      );
      const plan = yield* sql<{ readonly detail: string }>`
        EXPLAIN QUERY PLAN
        SELECT payload_json FROM orchestration_v2_projection_runs
        WHERE status = 'preparing' ORDER BY requested_at ASC, rowid ASC
      `;
      assert.include(plan[0]?.detail, "orchestration_v2_projection_runs_preparing_idx");
    }),
  );
});
