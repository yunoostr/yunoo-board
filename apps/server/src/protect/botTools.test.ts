import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { botToolRefusal } from "./botTools.ts";

const botThreads = new Set(["bot-thread"]);
const refusal = (tool: string, args: unknown) =>
  botToolRefusal({
    tool,
    args,
    environmentId: "here",
    isBotThread: (threadId) => Effect.succeed(botThreads.has(threadId)),
  });

it.effect("lets a protected bot read and open bots' threads", () =>
  Effect.gen(function* () {
    assert.isUndefined(yield* refusal("yunoo_thread_read", { threadId: "owner-thread" }));
    assert.isUndefined(yield* refusal("create_threads", { threads: [] }));
    assert.isUndefined(yield* refusal("yunoo_thread_send", { threadId: "bot-thread" }));
    assert.isUndefined(yield* refusal("html_render", { html: "<p>hi</p>" }));
    assert.isUndefined(yield* refusal("yunoo_project_list", { environmentId: "here" }));
  }),
);

it.effect("refuses what would run or write as the owner, and says why", () =>
  Effect.gen(function* () {
    assert.strictEqual(
      yield* refusal("yunoo_thread_send", { threadId: "owner-thread", message: "hi" }),
      "Protection is on: yunoo_thread_send is refused, as it would change a thread that runs as the owner.",
    );
    assert.include(yield* refusal("yunoo_project_update", {}), "under the owner's account");
    assert.include(yield* refusal("preview_open", {}), "browser and devices");
    assert.include(yield* refusal("yunoo_mcp_server_update", {}), "settings");
    assert.include(
      yield* refusal("yunoo_thread_read", { environmentId: "elsewhere", threadId: "t" }),
      "this Yunoo only",
    );
    assert.include(
      yield* refusal("a_tool_added_later", {}),
      "isn't on the list of tools a protected bot may use",
    );
  }),
);
