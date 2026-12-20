import { InboxItem } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { inboxDecisionCoversItem } from "./inbox-decision";

const base = {
  id: "item",
  threadId: "thread",
  botId: null,
  projectId: "project",
  title: "Title",
  summary: "Summary",
  createdAt: "2026-12-19T10:48:00.000Z",
  readAt: null,
  doneAt: null,
};
const decode = Schema.decodeSync(InboxItem);
const option = (label: string) => ({ label, description: "Option." });
const question = (
  questions: ReadonlyArray<{ id: string; allowCustomAnswer?: boolean }>,
  recommended?: Record<string, number[]>,
) =>
  decode({
    ...base,
    kind: "question",
    requestId: "request",
    responseCapability: "live",
    questions: questions.map((q) => ({
      ...q,
      header: q.id,
      question: `${q.id}?`,
      options: [option("A"), option("B")],
    })),
    ...(recommended === undefined ? {} : { ask: { type: "answer", recommended } }),
  });

describe("inboxDecisionCoversItem", () => {
  it("covers a question whose every part has a recommended answer", () => {
    expect(inboxDecisionCoversItem(question([{ id: "a" }, { id: "b" }], { a: [0], b: [1] }))).toBe(
      true,
    );
  });

  it("covers a single question the owner can answer in words", () => {
    expect(inboxDecisionCoversItem(question([{ id: "a" }]))).toBe(true);
  });

  it("leaves a several-part question without a recommendation to its card", () => {
    expect(inboxDecisionCoversItem(question([{ id: "a" }, { id: "b" }], { a: [0] }))).toBe(false);
  });

  it("leaves a single question that takes no free answer and has no recommendation to its card", () => {
    expect(inboxDecisionCoversItem(question([{ id: "a", allowCustomAnswer: false }]))).toBe(false);
  });
});
