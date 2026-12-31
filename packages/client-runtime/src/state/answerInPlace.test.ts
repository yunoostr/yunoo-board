import {
  BotAnswerInPlaceError,
  BotId,
  type BotMessage,
  BotMessageId,
  IsoDateTime,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  answerToSend,
  IN_PLACE_FIELD,
  inPlaceFailure,
  questionCardState,
  questionEnd,
  questionEndText,
  takesAnswerInPlace,
} from "./answerInPlace.ts";
import { storedMailView } from "./botMailRows.ts";

const LEA = BotId.make("lea");
const FELIX = BotId.make("felix");
const BOTS = [
  { id: LEA, name: "Léa" },
  { id: FELIX, name: "Félix" },
];
const question: BotMessage = {
  id: BotMessageId.make("q"),
  exchangeId: BotMessageId.make("q"),
  type: "question",
  fromBotId: LEA,
  fromThreadId: ThreadId.make("from-lea"),
  toBotId: FELIX,
  toThreadId: ThreadId.make("task-felix"),
  subject: "The poster",
  body: "Which size?",
  links: {},
  inReplyTo: null,
  createdAt: Schema.decodeSync(IsoDateTime)("2026-12-31T09:00:00.000Z"),
  status: "delivered",
};
const reply = (body: string, more: Partial<BotMessage> = {}): BotMessage => ({
  ...question,
  id: BotMessageId.make("r"),
  type: "reply",
  fromBotId: FELIX,
  fromThreadId: ThreadId.make("task-felix"),
  toBotId: LEA,
  toThreadId: ThreadId.make("from-lea"),
  body,
  inReplyTo: question.id,
  ...more,
});
const byOwner = (body: string, status: BotMessage["status"] = "delivered") =>
  reply(body, { fromOwner: true, status });

type Input = Parameters<typeof questionEnd>[0];
/** In the task of the bot that was asked. */
const inTask = (mail: ReadonlyArray<BotMessage>, typed = "", more: Partial<Input> = {}) =>
  questionEnd({
    view: storedMailView(question, BOTS),
    mail: [question, ...mail],
    reader: { id: FELIX, name: "Félix" },
    typed: typed === "" ? undefined : { [IN_PLACE_FIELD]: { customAnswer: typed } },
    opened: typed !== "",
    send: undefined,
    ...more,
  });
const line = ({ answered }: ReturnType<typeof questionEnd>) =>
  answered === null ? null : questionEndText(answered);

describe("how a question between two bots ends for the person", () => {
  it("says that they answered, in the task as in the thread that asked", () => {
    expect(line(inTask([byOwner("A3, please")]))).toBe(
      "You answered Léa in place of Félix: A3, please",
    );
    const inThread = questionEnd({
      view: storedMailView(byOwner("A3, please"), BOTS),
      asked: { id: "q", by: "Léa", byBotId: LEA, text: "Which size?" },
      mail: [],
      reader: { id: LEA, name: "Léa" },
      typed: undefined,
      opened: false,
      send: undefined,
    });
    expect(line(inThread)).toBe("You answered Léa in place of Félix: A3, please");
  });

  it("says that the bot was first only to someone who had begun to answer", () => {
    expect(inTask([reply("A2 is enough.")])).toEqual({ answered: null, unsent: null });
    const late = inTask([reply("A2 is enough.")], "A3");
    expect(line(late)).toBe("Félix answered Léa before you: A2 is enough");
    expect(late.unsent).toBe("A3");
    // Opened, and nothing written yet.
    expect(line(inTask([reply("A2 is enough.")], "", { opened: true }))).toContain("before you");
  });

  it("calls unsent only what did not arrive", () => {
    expect(inTask([byOwner("A3")], "A3").unsent).toBeNull();
    // Another device answered with other words.
    expect(inTask([byOwner("A2")], "A3").unsent).toBe("A3");
    expect(
      inTask([byOwner("A2")], "A3", { send: { status: "sending", option: null } }).unsent,
    ).toBeNull();
  });
});

describe("what the card of the question becomes", () => {
  const card = (
    state: Parameters<typeof questionCardState>[0]["state"],
    mail: ReadonlyArray<BotMessage>,
    typed = "",
  ) => questionCardState({ questionId: question.id, state, mail, end: inTask(mail, typed) });

  it("waits until the person's answer arrived, then leaves its place to a line", () => {
    expect(card("waiting", [])).toBe("waiting");
    expect(card("answered", [byOwner("A3", "sent")], "A3")).toBe("waiting");
    expect(card("answered", [byOwner("A3")], "A3")).toBeNull();
  });

  it("stays for who saw it wait, unless they had begun to answer", () => {
    expect(card("answered", [reply("A2")])).toBe("answered");
    expect(card("answered", [reply("A2")], "A3")).toBeNull();
    expect(card("calm", [reply("A2")])).toBeNull();
  });
});

it("takes an answer to a question that arrived and has none", () => {
  expect(takesAnswerInPlace(question)).toBe(true);
  expect(takesAnswerInPlace({ ...question, status: "answered" })).toBe(false);
  expect(takesAnswerInPlace({ ...question, status: "sent" })).toBe(false);
  expect(takesAnswerInPlace({ ...question, type: "handoff" })).toBe(false);
  expect(takesAnswerInPlace(undefined)).toBe(false);
  expect(answerToSend("  A3 \n")).toEqual({ given: "A3", tooLong: false, ready: true });
  expect(answerToSend("  ").ready).toBe(false);
  expect(answerToSend("a".repeat(20_001))).toMatchObject({ tooLong: true, ready: false });
});

it("leaves every answer that was not taken free to be sent again", () => {
  const refused = (reason: BotAnswerInPlaceError["reason"]) =>
    inPlaceFailure(new BotAnswerInPlaceError({ reason, message: "The store failed." }));
  // The other answer can still fail on its way: the question would then wait again.
  expect(refused("answered")).toEqual({
    status: "failed",
    message: "Another answer is already on its way. Yours did not leave: it stays here.",
  });
  expect(refused("closed").message).toContain("no longer waits");
  expect(refused("failed").message).toContain("The store failed.");
  expect(inPlaceFailure(new Error("socket closed")).message).toContain("could not confirm");
});
