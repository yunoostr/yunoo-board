import type { KnownBotMail } from "@yunoo/client-runtime/state/botRequests";
import type { ArrangedFeedEntry } from "@yunoo/client-runtime/work-log/arrange-thread-feed";
import { BotMessageId, botMailThreadMessageId, MessageId, RunId, ThreadId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { createBotRequestArranger } from "./bot-request-feed";

const AT = "2026-12-31T09:00:00.000Z";
const request = (id: string): ArrangedFeedEntry => ({
  type: "bot-request",
  id: `bot-request:${id}`,
  createdAt: AT,
  runId: RunId.make("run"),
  mail: { messageId: id, to: "nour", type: "question" },
});
const message = (id: string, role: "user" | "assistant" = "user"): ArrangedFeedEntry => ({
  type: "message",
  id,
  createdAt: AT,
  message: {
    id: MessageId.make(id),
    role,
    text: id,
    attachments: [],
    runId: null,
    sourceThreadId: ThreadId.make("here"),
    visibility: "local",
    streaming: false,
    createdAt: AT,
    updatedAt: AT,
  },
});
const reply = (id: string) => message(String(botMailThreadMessageId(BotMessageId.make(id))));
const mail: KnownBotMail = {
  openQuestions: new Set(),
  requestIds: new Set(["one", "two"]),
  requestByReply: new Map([["reply", "one"]]),
  answersInPlace: new Map([["mine", "asked"]]),
};
const input = { mail, revealedMessageId: null };

describe("createBotRequestArranger", () => {
  it("joins the requests of a turn on one line, which stands for their replies", () => {
    const answer = reply("reply");
    const rows = createBotRequestArranger()(
      [request("one"), request("two"), message("done", "assistant"), answer],
      input,
    );
    expect(rows.map(({ id }) => id)).toEqual(["bot-request:one", "done"]);
    const [line] = rows;
    if (line?.type !== "bot-requests") throw new Error("No line of requests");
    expect(line.requests.map(({ messageId }) => messageId)).toEqual(["one", "two"]);
    expect([...line.replies.keys()]).toEqual(["reply"]);
  });

  it("leaves in its place the reply the thread was opened at", () => {
    const answer = reply("reply");
    const rows = createBotRequestArranger()([request("one"), answer], {
      mail,
      revealedMessageId: answer.id,
    });
    expect(rows.map(({ id }) => id)).toEqual(["bot-request:one", answer.id]);
  });

  it("leaves out what the bot was told of the person's answer, under its question", () => {
    const notice = message("answered-in-place:mine");
    const ids = (rows: ReadonlyArray<ArrangedFeedEntry>) =>
      createBotRequestArranger()(rows, input).map(({ id }) => id);
    const question = reply("asked");
    expect(ids([question, notice])).toEqual([question.id]);
    expect(ids([notice])).toEqual([notice.id]);
  });

  it("gives back the same rows while they say the same", () => {
    const arrange = createBotRequestArranger();
    const rows = [request("one"), reply("reply")];
    expect(arrange([...rows], input)[0]).toBe(arrange(rows, input)[0]);
    const plain = [message("hello")];
    expect(arrange(plain, input)).toBe(plain);
  });
});
