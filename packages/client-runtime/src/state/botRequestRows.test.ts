import {
  BOT_ANSWERED_IN_PLACE_PREFIX,
  BOT_TASK_ENDED_WITHOUT_REPLY,
  BotId,
  type BotMessage,
  BotMessageId,
  botMailEndReplyId,
  botMailThreadMessageId,
  IsoDateTime,
  RunId,
  ThreadId,
} from "@yunoo/contracts";
import type { SentBotMail } from "@yunoo/shared/toolOutput";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  askedBot,
  botRequestsLabel,
  joinBotRequests,
  withoutInPlaceNotices,
} from "./botRequestRows.ts";

const AT = Schema.decodeSync(IsoDateTime)("2026-12-31T09:00:00.000Z");
const sent = (id: string, type: SentBotMail["type"] = "question"): SentBotMail => ({
  messageId: id,
  to: "nour",
  type,
});

describe("joinBotRequests", () => {
  interface Row {
    readonly id: string;
    readonly requests?: ReadonlyArray<SentBotMail>;
    readonly run?: string;
    readonly step?: boolean;
    readonly reply?: string;
    readonly note?: boolean;
  }
  const mail = {
    requestIds: new Set(["one", "two", "old"]),
    requestByReply: new Map([
      ["reply-one", "one"],
      ["reply-gone", "gone"],
    ]),
  };
  const join = (rows: ReadonlyArray<Row>, known: typeof mail | null = mail) =>
    joinBotRequests(rows, known, {
      asked: ({ requests, run = "run" }) =>
        requests === undefined ? null : { runId: RunId.make(run), requests },
      withRequests: (row, requests) => ({ ...row, requests }),
      isStep: ({ step }) => step === true,
      replyId: ({ reply }) => reply ?? null,
      rest: (row) => (row.note ? { id: `${row.id} note` } : null),
    }).map(({ id, requests }) =>
      requests === undefined ? id : requests.map(({ messageId }) => messageId),
    );
  const one: Row = { id: "a", requests: [sent("one")] };
  const two: Row = { id: "b", requests: [sent("two")] };

  it("joins the requests of a turn that only its work parts", () => {
    expect(join([one, { id: "step", step: true }, two])).toEqual([["one", "two"], "step"]);
    expect(join([one, { id: "words" }, two])).toEqual([["one"], "words", ["two"]]);
    expect(join([one, { ...two, run: "next" }])).toEqual([["one"], ["two"]]);
  });

  it("stands for the replies to its requests, and for no other", () => {
    expect(join([one, { id: "r", reply: "reply-one" }, { id: "g", reply: "reply-gone" }])).toEqual([
      ["one"],
      "g",
    ]);
    expect(join([one, { id: "r", reply: "reply-one", note: true }])).toEqual([["one"], "r note"]);
    // Without its request in sight, a reply keeps its own line.
    expect(join([{ id: "r", reply: "reply-one" }])).toEqual(["r"]);
    expect(join([one, { id: "r", reply: "reply-one" }], null)).toEqual([["one"], "r"]);
  });

  it("needs the mail to know a request whose call no longer says its type", () => {
    expect(join([{ id: "a", requests: [sent("old", null)] }])).toEqual([["old"]]);
    expect(join([{ id: "a", requests: [sent("other", null)] }])).toEqual([]);
  });
});

it("leaves out what a bot was told of the owner's answer, where its question says it", () => {
  const question = botMailThreadMessageId(BotMessageId.make("q"));
  const notice = `${BOT_ANSWERED_IN_PLACE_PREFIX}mine`;
  const shown = (
    answers: ReadonlyArray<readonly [string, string]> | null,
    more: { readonly found?: string; readonly rows?: ReadonlyArray<string> } = {},
  ) =>
    withoutInPlaceNotices(
      more.rows ?? [question, notice],
      answers === null ? null : { answersInPlace: new Map(answers) },
      {
        foundMessageId: more.found ?? null,
        receivedId: (row) => row,
        rest: () => null,
      },
    ).includes(notice);
  expect(shown([["mine", "q"]])).toBe(false);
  // Until the mail is known.
  expect(shown(null)).toBe(false);
  expect(shown([["mine", "q"]], { found: notice })).toBe(true);
  expect(shown([["mine", "q"]], { rows: [notice] })).toBe(true);
  expect(shown([])).toBe(true);
});

describe("what a line of requests says", () => {
  const reply = (id: string, from: string, body = "Two."): BotMessage => ({
    id: BotMessageId.make(`reply-${id}`),
    exchangeId: BotMessageId.make(id),
    type: "reply",
    fromBotId: BotId.make(from),
    fromThreadId: ThreadId.make(`task-${from}`),
    toBotId: BotId.make("felix"),
    toThreadId: ThreadId.make("here"),
    subject: "The prices",
    body,
    links: {},
    inReplyTo: BotMessageId.make(id),
    createdAt: AT,
    status: "delivered",
  });
  const ended = (id: string, from: string): BotMessage => ({
    ...reply(id, from, BOT_TASK_ENDED_WITHOUT_REPLY.failed),
    id: BotMessageId.make(botMailEndReplyId(BotMessageId.make(id))),
  });
  const bots = ["nour", "ines", "marin", "cap", "felix"].map((id) => ({
    id: BotId.make(id),
    name: id[0]!.toUpperCase() + id.slice(1),
  }));
  const asked = (id: string, mail: ReadonlyArray<BotMessage>, to = "nour") =>
    askedBot({ messageId: id, to, type: "question" }, [], mail, bots);
  const label = (...entries: ReadonlyArray<ReturnType<typeof asked>>) =>
    botRequestsLabel(entries, "en");

  it("reads a request from its reply once the mail no longer has it", () => {
    expect(asked("a", [reply("a", "ines")])).toMatchObject({
      name: "Ines",
      askedBy: "Felix",
      text: "The prices",
      outcome: "answered",
      taskId: "task-ines",
    });
    expect(asked("a", [ended("a", "ines")]).outcome).toBe("unanswered");
    expect(asked("a", [])).toMatchObject({ outcome: "unknown", reply: null, taskId: null });
  });

  it("never says that all replied while one did not", () => {
    const ines = asked("a", [reply("a", "ines")]);
    const marin = asked("b", [reply("b", "marin")]);
    const silent = asked("c", [ended("c", "cap")]);
    expect(label(ines, marin)).toBe("Ines and Marin replied");
    expect(label(ines, silent)).toBe("Ines replied, not Cap");
    expect(label(silent)).toBe("Cap did not reply");
    expect(label(ines, asked("d", []))).toBe("I asked Ines and nour");
    // The owner answered in the place of one of them: nobody reads that this bot replied.
    const inPlace = asked("f", [{ ...reply("f", "nour"), fromOwner: true }]);
    expect(label(ines, inPlace)).toBe("2 of 2 replies");
    expect(label(inPlace, silent)).toBe("1 of 2 replies");
    // The same bot replied to one request and not to the other.
    expect(label(ines, asked("e", [ended("e", "ines")]))).toBe("1 of 2 requests got a reply");
  });
});
