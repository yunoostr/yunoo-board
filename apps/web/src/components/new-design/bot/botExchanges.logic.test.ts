import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import { BotId, type BotMessage, BotMessageId, ThreadId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { botExchanges, filterExchanges } from "./botExchanges.logic";

const felix = BotId.make("felix");
const nour = BotId.make("nour");
const letter = (id: string, at: string, overrides: Partial<BotMessage> = {}): BotMessage => ({
  id: BotMessageId.make(id),
  type: "question",
  fromBotId: felix,
  fromThreadId: ThreadId.make("felix-1"),
  toBotId: nour,
  toThreadId: ThreadId.make("nour-1"),
  subject: id,
  body: "",
  links: {},
  inReplyTo: null,
  exchangeId: BotMessageId.make(id),
  createdAt: `2026-12-11T${at}:00.000Z`,
  status: "answered",
  ...overrides,
});
const reply = (
  id: string,
  at: string,
  to: BotMessage,
  status: BotMessage["status"] = "delivered",
) =>
  letter(id, at, {
    type: "reply",
    fromBotId: nour,
    toBotId: felix,
    inReplyTo: to.id,
    exchangeId: to.exchangeId,
    status,
  });
const price = letter("price", "09:00");
const stock = letter("stock", "10:00");
const thread = {
  id: ThreadId.make("felix-1"),
  createdAt: "2026-12-11T08:00:00.000Z",
  updatedAt: "2026-12-11T08:00:00.000Z",
  latestRun: null,
} as BotThread;

it("reads a message and its answers as one exchange, the latest to move first", () => {
  const { exchanges, tasks } = botExchanges(
    [thread],
    [price, stock, reply("price-answer", "11:00", price)],
    felix,
  );
  expect(
    exchanges.map(({ head, letters }) => [
      head.message.id,
      letters.map(({ message }) => message.id as string),
    ]),
  ).toEqual([
    ["price", ["price", "price-answer"]],
    ["stock", ["stock"]],
  ]);
  expect(tasks.map(({ kind }) => kind)).toEqual(["task"]);
});

it("says that the last answer did not arrive rather than that there was one", () => {
  const { exchanges } = botExchanges(
    [],
    [price, reply("price-answer", "11:00", price, "dropped")],
    felix,
  );
  expect(exchanges[0]?.state).toBe("dropped");
});

it("finds an exchange by its first message, and by its answers when asked for replies", () => {
  const { exchanges } = botExchanges(
    [],
    [price, stock, reply("price-answer", "11:00", price)],
    felix,
  );
  const found = (filter: Parameters<typeof filterExchanges>[1]) =>
    filterExchanges(exchanges, filter).map(({ head }) => head.message.id as string);
  expect(found({ direction: "all", kind: "reply" })).toEqual(["price"]);
  expect(found({ direction: "sent", kind: "reply" })).toEqual([]);
  expect(found({ direction: "sent", kind: "question" })).toEqual(["price", "stock"]);
  expect(found({ direction: "received", kind: "all" })).toEqual([]);
});
