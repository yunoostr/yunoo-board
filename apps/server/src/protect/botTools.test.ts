import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { botToolRefusal, isBotThreadNow } from "./botTools.ts";

// "bot-thread" is a bot's thread with no session or one under the bots' account; any other is
// the owner's, or a bot's thread whose live session still runs as the owner.
const refusal = (tool: string, args: unknown) =>
  botToolRefusal({
    tool,
    args,
    environmentId: "here",
    isBotThread: (threadId) => Effect.succeed(threadId === "bot-thread"),
  });

it.effect("lets a protected bot work on bots' threads and its own tasks", () =>
  Effect.gen(function* () {
    assert.isUndefined(yield* refusal("yunoo_thread_read", { threadId: "bot-thread" }));
    assert.isUndefined(yield* refusal("yunoo_thread_send", { threadId: "bot-thread" }));
    assert.isUndefined(yield* refusal("delegate_task", { task: "x", isolation: "shared" }));
    assert.isUndefined(yield* refusal("task_cancel", { taskId: "task-1" }));
    assert.isUndefined(yield* refusal("html_render", { html: "<p>hi</p>" }));
    assert.isUndefined(yield* refusal("yunoo_project_list", { environmentId: "here" }));
  }),
);

it.effect("keeps a protected bot off the owner's threads, and says why", () =>
  Effect.gen(function* () {
    assert.strictEqual(
      yield* refusal("yunoo_thread_send", { threadId: "owner-thread", message: "hi" }),
      "Protection is on: yunoo_thread_send is refused, as it would change a thread that runs as the owner.",
    );
    assert.include(yield* refusal("yunoo_thread_read", { threadId: "owner-thread" }), "the owner");
    assert.include(yield* refusal("yunoo_thread_list", {}), "bots' threads only");
    assert.include(yield* refusal("yunoo_thread_search", { query: "x" }), "bots' threads only");
    assert.include(yield* refusal("yunoo_workflow_stop", {}), "workflows");
  }),
);

it.effect("checks every thread that organizing or grouping would change", () =>
  Effect.gen(function* () {
    const setAfter = { action: "set_after", threadId: "bot-thread" };
    assert.isUndefined(
      yield* refusal("yunoo_thread_organize", { ...setAfter, after: ["bot-thread"] }),
    );
    for (const args of [
      { ...setAfter, threadId: "owner-thread", after: [] },
      { ...setAfter, after: ["bot-thread", "owner-thread"] },
    ])
      assert.include(yield* refusal("yunoo_thread_organize", args), "runs as the owner");
    const group = { id: "payment", name: "Payment" };
    assert.isUndefined(
      yield* refusal("yunoo_thread_group", { action: "group", threadId: "bot-thread", group }),
    );
    assert.include(
      yield* refusal("yunoo_thread_group", { action: "rename", group }),
      "threads that run as the owner",
    );
  }),
);

it.effect("refuses another environment at any depth, read as the tool's schema reads it", () =>
  Effect.gen(function* () {
    for (const args of [
      { environmentId: "elsewhere" },
      { task: "x", target: { environmentId: "elsewhere" } },
      { task: "x", target: '{"environmentId":"elsewhere","model":null}' },
      { threads: [{ prompt: "x", target: { environmentId: "elsewhere" } }] },
    ]) {
      assert.include(
        yield* refusal("delegate_task", args),
        "this Yunoo only",
        JSON.stringify(args),
      );
    }
  }),
);

it.effect("refuses what would have Yunoo run git where bots write", () =>
  Effect.gen(function* () {
    for (const tool of [
      "create_threads",
      "yunoo_thread_launch",
      "yunoo_worktree_status",
      "yunoo_worktree_handoff",
      "pull_request_create",
      "schedule_task",
    ]) {
      assert.include(yield* refusal(tool, {}), "shared work folders", tool);
    }
    assert.include(
      yield* refusal("delegate_task", { task: "x", isolation: "worktree" }),
      "shared work folders",
    );
  }),
);

it.effect("refuses what would run or write as the owner", () =>
  Effect.gen(function* () {
    assert.include(yield* refusal("yunoo_project_update", {}), "under the owner's account");
    assert.include(yield* refusal("preview_open", {}), "browser and devices");
    assert.include(yield* refusal("yunoo_mcp_server_update", {}), "settings");
    assert.include(
      yield* refusal("a_tool_added_later", {}),
      "isn't on the list of tools a protected bot may use",
    );
  }),
);

it("counts a bot's thread whose live session runs as the owner as the owner's", () => {
  const bot = { botId: "arthur" };
  assert.isTrue(isBotThreadNow(bot, false));
  assert.isTrue(isBotThreadNow({ originBot: { botId: "arthur" } }, false));
  assert.isFalse(isBotThreadNow(bot, true));
  assert.isFalse(isBotThreadNow({}, false));
  assert.isFalse(isBotThreadNow(null, false));
});
