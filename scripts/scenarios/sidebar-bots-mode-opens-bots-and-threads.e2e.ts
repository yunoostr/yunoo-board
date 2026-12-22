/// <reference lib="dom" />
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { type BotId, CommandId, ProviderInstanceId, ThreadId } from "@yunoo/contracts";
import { expect } from "e2e";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

import { YUNOO_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./yunoo.ts";

const uuid = Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4());

/**
 * Creates a bot and gives it the threads. A bot runs only on Claude, Codex or OhMyPi: it names
 * Claude, which scenarios leave off, and nothing runs, since the threads are idle when moved.
 */
const botWithThreads = Effect.fn("scenario.botWithThreads")(
  function* (origin: string, threadIds: ReadonlyArray<string>) {
    const client = yield* rpcClient(YUNOO_HOME, origin);
    const bot = yield* client["bots.create"]({
      name: "Scenario bot",
      role: "Checks the sidebar",
      model: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" },
    });
    for (const threadId of threadIds) {
      yield* client["orchestration.dispatchCommand"]({
        type: "thread.bot.set",
        commandId: CommandId.make(yield* uuid),
        threadId: ThreadId.make(threadId),
        botId: bot.id,
      });
    }
    return bot.id;
  },
  Effect.scoped,
  Effect.provide(NodeCrypto.layer),
);

const deleteBot = Effect.fn("scenario.deleteBot")(function* (origin: string, id: BotId) {
  const client = yield* rpcClient(YUNOO_HOME, origin);
  yield* client["bots.delete"]({ id });
}, Effect.scoped);

test(
  "The bots mode opens a bot, its threads, its finished ones and a thread without a bot",
  WEB,
  async ({ yunoo, app, browser }) => {
    const project = await yunoo.project("demo");
    const first = await yunoo.thread({ project, title: "First task", messages: ["Start"] });
    const second = await yunoo.thread({ project, title: "Second task", messages: ["Start"] });
    const plain = await yunoo.thread({ project, title: "Plain work", messages: ["Start"] });
    const origin = app.baseUrl ?? "";
    const botId = await runPromise(botWithThreads(origin, [first.threadId, second.threadId]));
    try {
      await browser.addInitScript(() => {
        const key = "yunoo:client-settings:v1";
        const settings = JSON.parse(localStorage.getItem(key) ?? "{}");
        localStorage.setItem(key, JSON.stringify({ ...settings, sidebarMode: "bots" }));
      });
      await yunoo.open();
      const at = (pattern: RegExp) => async () =>
        pattern.test(await browser.evaluate(() => location.pathname));

      // The bot's row opens its chat, and stays marked while it is open.
      const botRow = browser.locator(`[data-testid="sidebar-bot-${botId}"]`);
      await botRow.waitFor();
      await botRow.tap();
      await expect.poll(() => botRow.getAttribute("aria-current")).toBe("page");

      // The bot's finished threads wait behind "2 done threads", which unfolds them in place.
      const firstRow = browser.locator(`[data-testid="sidebar-bot-thread-${first.threadId}"]`);
      expect(await firstRow.count()).toBe(0);
      const done = browser.locator(`[data-testid="sidebar-bot-done-${botId}"]`);
      expect(await done.textContent()).toBe("2 done threads");
      await done.tap();
      await firstRow.tap();
      await expect.poll(at(new RegExp(`/${encodeURIComponent(first.threadId)}$`))).toBe(true);
      await browser.locator(`[data-testid="sidebar-bot-thread-${second.threadId}"]`).waitFor();
      await app.screenshot("bots-mode-finished-thread-open");

      // The thread without a bot sits behind the folded row at the bottom.
      await browser.locator('[data-testid="sidebar-loose-threads"]').tap();
      await browser.locator(`[data-sidebar-row$=":${plain.threadId}"]`).tap();
      await expect.poll(at(new RegExp(`/${encodeURIComponent(plain.threadId)}$`))).toBe(true);
    } finally {
      await runPromise(deleteBot(origin, botId));
    }
  },
);
