import { BotId, type BotMessage, BotMessageId, ThreadId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botExchanges } from "./bot-exchanges.logic";

const basile = BotId.make("basile");
const ondine = BotId.make("ondine");
const marius = BotId.make("marius");

const message = (id: string, part: Partial<BotMessage> = {}): BotMessage => ({
  id: BotMessageId.make(id),
  type: "question",
  fromBotId: basile,
  fromThreadId: ThreadId.make("thread-basile"),
  toBotId: ondine,
  toThreadId: ThreadId.make("thread-ondine"),
  subject: "Which glaze for the bowls?",
  body: "",
  links: {},
  inReplyTo: null,
  exchangeId: BotMessageId.make(id),
  createdAt: "2026-12-30T10:00:00.000Z",
  status: "delivered",
  ...part,
});

const replyTo = (question: BotMessage, part: Partial<BotMessage> = {}) =>
  message(`${question.id}-reply`, {
    type: "reply",
    fromBotId: question.toBotId,
    toBotId: question.fromBotId,
    inReplyTo: question.id,
    exchangeId: question.exchangeId,
    createdAt: "2026-12-30T11:00:00.000Z",
    ...part,
  });

const stateOf = (...messages: ReadonlyArray<BotMessage>) =>
  botExchanges(messages, basile)[0]?.state;

describe("botExchanges", () => {
  it("keeps the exchanges of the bot, whoever wrote first, with the other bot of each", () => {
    const sent = message("sent");
    const received = message("received", { fromBotId: marius, toBotId: basile });
    const others = message("others", { fromBotId: marius, toBotId: ondine });
    expect(
      botExchanges([sent, received, others], basile).map(({ id, otherBotId }) => [id, otherBotId]),
    ).toEqual([
      ["sent", ondine],
      ["received", marius],
    ]);
  });

  it("puts first the exchange that moved last, under its first message", () => {
    const old = message("old");
    const recent = message("recent", { createdAt: "2026-12-30T10:30:00.000Z" });
    const list = botExchanges([old, recent, replyTo(old, { subject: "Celadon" })], basile);
    expect(list.map(({ head, count }) => [head.id, count])).toEqual([
      ["old", 2],
      ["recent", 1],
    ]);
  });

  it("is open until it is answered, or the bot goes on without the answer", () => {
    const question = message("question");
    expect(stateOf(question)).toBe("open");
    expect(stateOf(question, replyTo(question))).toBe("done");
    expect(stateOf({ ...question, status: "answered" })).toBe("done");
    expect(stateOf({ ...question, continuedWithout: true })).toBe("done");
  });

  it("says when the last message never arrived", () => {
    const question = message("question");
    expect(stateOf({ ...question, status: "dropped" })).toBe("undelivered");
    expect(stateOf(question, replyTo(question, { status: "dropped" }))).toBe("undelivered");
  });
});
