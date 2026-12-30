import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../persistence/Migrations.ts";
import { unsignedTasks } from "./unsignedTasks.ts";

it.effect("names the old tasks of an agent that nothing says a bot didn't write", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    const old = "2020-01-01T09:00:00.000Z";
    const daily = { type: "daily", time: "09:00" };
    const once = { type: "once", runAt: "2020-01-02T09:00:00.000Z" };
    const task = Effect.fnUntraced(function* (
      name: string,
      given: {
        readonly by?: string;
        readonly at?: string;
        readonly bot?: string;
        readonly writer?: string;
        readonly schedule?: typeof daily | typeof once;
        readonly isOn?: boolean;
        /** What its thread holds, for a task that goes on in one. */
        readonly thread?: { readonly botId?: string; readonly originBot?: string };
      } = {},
    ) {
      const at = given.at ?? old;
      const graph = JSON.stringify({
        trigger: { type: "scheduledTask", schedule: given.schedule ?? daily },
        steps: [{ id: "prompt", title: "", type: "prompt", prompt: "Look", bot: given.bot }],
        links: [],
      });
      yield* sql`
        INSERT INTO automations (automation_id, name, draft_json, draft_updated_at, enabled,
          published_version, created_at, updated_at)
        VALUES (${name}, ${name}, ${graph}, ${at}, ${given.isOn === false ? 0 : 1}, 1, ${at}, ${at})
      `;
      yield* sql`
        INSERT INTO automation_versions (automation_id, version, graph_json, published_at)
        VALUES (${name}, 1, ${graph}, ${at})
      `;
      yield* sql`
        INSERT INTO automation_tasks (automation_id, task_id, thread_id, created_by, creation_source)
        VALUES (${name}, ${name}, ${given.thread === undefined ? null : name},
          ${given.by ?? "agent"}, 'mcp')
      `;
      if (given.writer !== undefined) {
        yield* sql`
          INSERT INTO automation_bot_prompts (automation_id, prompt, bot_id)
          VALUES (${name}, 'Look', ${given.writer})
        `;
      }
      if (given.thread !== undefined) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_threads (thread_id, project_id, title,
            default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
          VALUES (${name}, 'p', 't', 'codex', 'full-access', 'default', ${at}, ${at},
            ${JSON.stringify(given.thread)})
        `;
      }
    });
    yield* task("paused", { isOn: false });
    yield* task("alone");
    yield* task("in a thread of the owner's", { thread: {} });
    yield* task("the owner's", { by: "user" });
    yield* task("since", { at: "2999-01-01T09:00:00.000Z" });
    yield* task("a bot's", { bot: "hugo" });
    yield* task("known to be a bot's", { writer: "hugo" });
    yield* task("in a bot's thread", { thread: { botId: "hugo" } });
    yield* task("in a thread a bot opened", { thread: { originBot: "hugo" } });
    yield* task("over", { schedule: once, isOn: false });
    assert.deepStrictEqual(
      (yield* unsignedTasks).map(({ id, name }) => [id, name]),
      ["alone", "in a thread of the owner's", "paused"].map((name) => [name, name]),
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
