import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("162_AutomationMarksInUtc", (it) => {
  it.effect("puts every date of a mark in UTC, and leaves what is none", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 161 });
      const url = "https://gitlab.example.com/@acme/web/-/issues/1";
      const at = "2026-12-23T09:02:00.120-08:00";
      yield* sql`PRAGMA foreign_keys = OFF`;
      for (const id of ["dated", "empty"]) {
        const date = id === "dated" ? at : "";
        const ids = JSON.stringify(id === "dated" ? [url, `${url}@${at}`] : []);
        yield* sql`
          INSERT INTO automation_watches (automation_id, marker_at, marker_ids_json, since, settled)
          VALUES (${id}, ${date}, ${ids}, NULL, 1)
        `;
        yield* sql`
          INSERT INTO automation_watch_sources (
            automation_id, source, marker_at, marker_ids_json, looked_json, placed, complete,
            known_at
          ) VALUES (${id}, 'gitlab.example.com acme/web', ${date}, ${ids}, ${ids}, 1, 1, ${date})
        `;
        yield* sql`
          INSERT INTO automation_baselines (automation_id, complete, at) VALUES (${id}, 1, ${date})
        `;
      }
      yield* sql`
        INSERT INTO automation_watches (automation_id, marker_at, marker_ids_json, since, settled)
        VALUES ('unreadable', ${at}, 'no JSON', NULL, 1)
      `;
      yield* runMigrations({ toMigrationInclusive: 162 });
      const utc = "2026-12-23T17:02:00.120Z";
      const ids = JSON.stringify([url, `${url}@${utc}`]);
      assert.deepStrictEqual(
        yield* sql`
          SELECT w.marker_at AS a, w.marker_ids_json AS b, s.marker_at AS c, s.marker_ids_json AS d,
                 s.looked_json AS e, s.known_at AS f, l.at AS g
          FROM automation_watches w
          JOIN automation_watch_sources s ON s.automation_id = w.automation_id
          JOIN automation_baselines l ON l.automation_id = w.automation_id
          ORDER BY w.automation_id
        `,
        [
          { a: utc, b: ids, c: utc, d: ids, e: ids, f: utc, g: utc },
          { a: "", b: "[]", c: "", d: "[]", e: "[]", f: "", g: "" },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`
          SELECT marker_at AS a, marker_ids_json AS b FROM automation_watches
          WHERE automation_id = 'unreadable'
        `,
        [{ a: utc, b: "no JSON" }],
      );
    }),
  );
});
