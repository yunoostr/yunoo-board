import type { ArrangedFeedEntry } from "@yunoo/client-runtime/work-log/arrange-thread-feed";
import type { ConversationAsk } from "@yunoo/client-runtime/state/conversationAsks";
import {
  BotId,
  EnvironmentId,
  MessageId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { createQuestionArranger } from "./question-feed";

const at = (minute: number) => `2026-12-31T09:${String(minute).padStart(2, "0")}:00.000Z`;
const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("here");
const nour = BotId.make("nour");

const message = (id: string, minute: number): ArrangedFeedEntry => ({
  type: "message",
  id,
  createdAt: at(minute),
  message: {
    id: MessageId.make(id),
    role: "assistant",
    text: id,
    attachments: [],
    runId: null,
    sourceThreadId: threadId,
    visibility: "local",
    streaming: false,
    createdAt: at(minute),
    updatedAt: at(minute),
  },
});
const fold = (minute: number, ...workRowIds: ReadonlyArray<string>): ArrangedFeedEntry => ({
  type: "run-fold",
  id: "fold",
  createdAt: at(minute),
  runId: RunId.make("run"),
  label: "Worked",
  expanded: true,
  workRowIds,
});
const question = (id: string, minute: number): ConversationAsk => ({
  kind: "question",
  requestId: RuntimeRequestId.make(id),
  createdAt: at(minute),
  environmentId,
  threadId,
  botId: nour,
  waited: false,
  question: {
    requestId: RuntimeRequestId.make(id),
    createdAt: at(minute),
    questions: [],
    dismissible: false,
    responseCapability: "live",
  },
});
const input = (
  asks: ReadonlyArray<ConversationAsk>,
  openId: string | null = null,
): Parameters<ReturnType<typeof createQuestionArranger>>[1] => ({
  asks,
  openId,
  own: { environmentId, threadId, botId: nour },
  answeredByAgent: new Set(),
});
const ids = (rows: ReturnType<ReturnType<typeof createQuestionArranger>>) =>
  rows.map((row) => (row.type === "question" && row.open ? `${row.id} open` : row.id));

describe("createQuestionArranger", () => {
  it("puts each question where it came, one of them open", () => {
    const rows = [message("a", 1), message("b", 5)];
    expect(
      ids(createQuestionArranger()(rows, input([question("q", 3), question("r", 9)], "q"))),
    ).toEqual(["a", "question:q open", "b", "question:r"]);
  });

  it("never puts one between the steps of a turn whose work is open", () => {
    const rows = [message("a", 1), fold(2, "step"), message("step", 4), message("b", 6)];
    expect(ids(createQuestionArranger()(rows, input([question("q", 3)])))).toEqual([
      "a",
      "fold",
      "step",
      "question:q",
      "b",
    ]);
  });

  it("gives back the same rows while they say the same", () => {
    const arrange = createQuestionArranger();
    const rows = [message("a", 1)];
    expect(arrange(rows, input([]))).toBe(rows);
    const ask = question("q", 3);
    const before = arrange(rows, input([ask], "q"));
    expect(arrange([...rows], input([{ ...ask }], "q"))[1]).toBe(before[1]);
    expect(arrange(rows, input([ask]))[1]).not.toBe(before[1]);
  });
});
