import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("171_AutomationBotPrompts", (it) => {
  it.effect("counts what a bot was to send as the bot's, in every version and the draft", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 170 });
      const at = "2026-12-29T09:00:00.000Z";
      const graph = (prompt: string, bot?: string) =>
        JSON.stringify({
          trigger: { type: "scheduledTask" },
          steps: [
            { id: "prompt", title: "", type: "prompt", prompt, bot },
            { id: "ask", title: "", type: "bot", bot: "camille" },
          ],
          links: [],
        });
      const automation = Effect.fnUntraced(function* (
        id: string,
        draft: string,
        versions: ReadonlyArray<string>,
        isTask = true,
      ) {
        yield* sql`
          INSERT INTO automations (
            automation_id, name, draft_json, draft_updated_at, created_at, updated_at
          ) VALUES (${id}, ${id}, ${draft}, ${at}, ${at}, ${at})
        `;
        for (const [index, version] of versions.entries()) {
          yield* sql`
            INSERT INTO automation_versions (automation_id, version, graph_json, published_at)
            VALUES (${id}, ${index + 1}, ${version}, ${at})
          `;
        }
        if (!isTask) return;
        yield* sql`
          INSERT INTO automation_tasks (automation_id, task_id, created_by, creation_source)
          VALUES (${id}, ${`task-${id}`}, 'agent', 'mcp')
        `;
      });
      yield* automation("bots", graph("Drafted", "arthur"), [graph("First", "arthur")]);
      // Its owner took the bot off since: the same words are still the bot's.
      yield* automation("lost", graph("Same"), [graph("Same", "arthur"), graph("Same")]);
      yield* automation("owners", graph("Mine"), [graph("Mine"), "not JSON"]);
      yield* automation("noTask", graph("Other", "arthur"), [graph("Other", "arthur")], false);
      yield* runMigrations({ toMigrationInclusive: 171 });
      assert.deepStrictEqual(
        yield* sql`
          SELECT automation_id AS id, prompt, bot_id AS bot FROM automation_bot_prompts
          ORDER BY automation_id, prompt
        `,
        [
          { id: "bots", prompt: "Drafted", bot: "arthur" },
          { id: "bots", prompt: "First", bot: "arthur" },
          { id: "lost", prompt: "Same", bot: "arthur" },
        ],
      );
      yield* sql`PRAGMA foreign_keys = ON`;
      yield* sql`DELETE FROM automation_versions`;
      yield* sql`DELETE FROM automations`;
      assert.deepStrictEqual(yield* sql`SELECT * FROM automation_bot_prompts`, []);
    }),
  );
});
