import { InboxQuestionItem } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { inboxAskText, userInputQuestionParts } from "./inboxAsk.ts";

type Question = InboxQuestionItem["questions"][number];

const question = (id: string, header: string, text: string): Question => ({
  id,
  header,
  question: text,
  options: [{ label: "Yes", description: "Yes" }],
});

const decodeQuestionItem = Schema.decodeSync(InboxQuestionItem);

const CONTEXT =
  "COU-875 is merged (PR #367). The coordinator thread is gone. COU-876 and COU-873 have no thread.";

describe("userInputQuestionParts", () => {
  it("keeps a well-filled question and hides its label", () => {
    expect(userInputQuestionParts([question("q1", "Logs", "Keep 14 days of logs?")])).toEqual({
      context: null,
      questions: [{ id: "q1", title: "Keep 14 days of logs?", context: null }],
    });
  });

  it("asks the header when the agent put the question there and the context in the question", () => {
    const report = "New article B004.\n\n- Preview: https://acme.dev/preview\n- Angle: the checks";
    expect(userInputQuestionParts([question("q1", "Do I publish B004?", report)])).toEqual({
      context: null,
      questions: [{ id: "q1", title: "Do I publish B004?", context: report }],
    });
  });

  it("shows the context once when every question repeats it", () => {
    expect(
      userInputQuestionParts([
        question("q1", "Do I start the remaining tickets?", CONTEXT),
        question("q2", "Final report to Hugo", CONTEXT),
      ]),
    ).toEqual({
      context: CONTEXT,
      questions: [
        { id: "q1", title: "Do I start the remaining tickets?", context: null },
        { id: "q2", title: "Final report to Hugo", context: null },
      ],
    });
  });

  it("keeps the question when both fields ask one", () => {
    expect(userInputQuestionParts([question("q1", "Merge?", "Do I merge PR #42?")])).toEqual({
      context: null,
      questions: [{ id: "q1", title: "Do I merge PR #42?", context: null }],
    });
  });

  it("keeps different questions apart", () => {
    expect(
      userInputQuestionParts([
        question("q1", "Cache", "Where to cache?"),
        question("q2", "TTL", "How long?"),
      ]).questions.map((part) => part.title),
    ).toEqual(["Where to cache?", "How long?"]);
  });
});

it("titles an item with the question, not the context the agent put in its place", () => {
  const item = decodeQuestionItem({
    id: "i1",
    threadId: "t1",
    botId: null,
    projectId: "p1",
    title: "COU-875",
    summary: CONTEXT,
    createdAt: "2026-01-01T10:00:00.000Z",
    readAt: null,
    doneAt: null,
    kind: "question",
    requestId: "r1",
    ask: { type: "answer" },
    questions: [
      question("q1", "Do I start the remaining tickets?", CONTEXT),
      question("q2", "Final report to Hugo", CONTEXT),
    ],
  });
  expect(inboxAskText(item, () => null).question).toBe("Do I start the remaining tickets?");
});
