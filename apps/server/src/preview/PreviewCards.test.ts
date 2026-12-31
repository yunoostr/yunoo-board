import { assert, it } from "@effect/vitest";
import { BotId, RunId, ThreadId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as ShownCards from "../orchestration-v2/ShownCards.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as PreviewCards from "./PreviewCards.ts";

const threadId = ThreadId.make("chat");

const makeChat = () => {
  const chat = {
    run: "one",
    isWritten: true,
    cards: [] as Array<ShownCards.ShownCard>,
    /** What the cards written since the last look say. */
    news: () =>
      chat.cards.splice(0).map(({ runId, name, target }) => {
        assert.equal(target.tool, "browser");
        return target.tool === "browser" ? [runId, name, target.url, target.tabId] : [];
      }),
  };
  const layer = PreviewCards.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ShownCards.ShownCards)({
          write: (card) => Effect.sync(() => (chat.cards.push(card), chat.isWritten)),
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.sync(() => ({
              ...liveThreadShell(id, { activeRunId: RunId.make(chat.run) }),
              botId: BotId.make("bot"),
            })),
        }),
      ),
    ),
  );
  return { chat, layer };
};

const open = (url: string | null, title: string | null = null, tabId: string | null = "tab") =>
  PreviewCards.PreviewCards.pipe(
    Effect.flatMap((cards) => cards.opened(threadId, { tabId, url, title })),
  );

it.effect("writes one card for a page in a turn, and again in the next one", () => {
  const { chat, layer } = makeChat();
  return Effect.gen(function* () {
    yield* open("http://localhost:3000/");
    yield* open("http://localhost:3000/#prices");
    assert.deepEqual(chat.news(), [["one", "localhost:3000/", "http://localhost:3000/", "tab"]]);
    // The title came with the second look.
    yield* open("http://localhost:3000/", " Shop ");
    yield* open("http://localhost:3000/", "Shop");
    assert.deepEqual(chat.news(), [["one", "Shop", "http://localhost:3000/", "tab"]]);
    chat.run = "two";
    yield* open("http://localhost:3000/", "Shop");
    assert.deepEqual(chat.news(), [["two", "Shop", "http://localhost:3000/", "tab"]]);
  }).pipe(Effect.provide(layer));
});

it.effect("no longer leads to a tab that the bot took to another page", () => {
  const { chat, layer } = makeChat();
  return Effect.gen(function* () {
    yield* open("https://shop.test/", "Shop");
    chat.run = "two";
    yield* open("https://shop.test/#/cart", "Cart");
    yield* open("https://shop.test/", "Shop", "other tab");
    assert.deepEqual(chat.news(), [
      ["one", "Shop", "https://shop.test/", "tab"],
      ["one", "Shop", "https://shop.test/", undefined],
      ["two", "Cart", "https://shop.test/#/cart", "tab"],
      ["two", "Shop", "https://shop.test/", "other tab"],
    ]);
  }).pipe(Effect.provide(layer));
});

it.effect("writes nothing for what no card can lead to", () => {
  const { chat, layer } = makeChat();
  return Effect.gen(function* () {
    yield* open(null);
    yield* open("about:blank");
    yield* open("file:///etc/hosts");
    yield* open("https://shop.test/", "Shop", null);
    const cards = yield* PreviewCards.PreviewCards;
    yield* cards.opened(threadId, {
      tabId: "tab",
      url: "https://down.test/",
      title: null,
      loadError: { code: -105, description: "not found", url: "https://down.test/" },
    });
    assert.deepEqual(chat.news(), []);
    yield* open("https://me:secret@shop.test/", "Shop");
    assert.deepEqual(chat.news(), [["one", "Shop", "https://shop.test/", "tab"]]);
  }).pipe(Effect.provide(layer));
});

it.effect("tries again when a card could not be written", () => {
  const { chat, layer } = makeChat();
  return Effect.gen(function* () {
    chat.isWritten = false;
    yield* open("https://shop.test/");
    chat.isWritten = true;
    yield* open("https://shop.test/");
    yield* open("https://shop.test/");
    assert.equal(chat.news().length, 2);
  }).pipe(Effect.provide(layer));
});

it.effect("leaves a chat without a bot as it was", () => {
  const layer = PreviewCards.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ShownCards.ShownCards)({ write: () => Effect.die("written") }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.succeed(liveThreadShell(id, { activeRunId: RunId.make("one") })),
        }),
      ),
    ),
  );
  return open("https://shop.test/").pipe(Effect.provide(layer));
});
