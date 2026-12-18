import { describe, expect, it } from "vite-plus/test";
import { mFallback } from "gt-react";

import type { InboxItem } from "@yunoo/contracts";

import { inboxAskText, inboxDecisionText } from "./inboxAsk";

const names: Record<string, string> = { "bot-1": "Arthur", "bot-2": "Romane" };
const botName = (id: string | null) => (id === null ? null : (names[id] ?? null));
const label = (outcome: string) => `label:${outcome}`;

const base = {
  id: "i",
  threadId: "t",
  botId: "bot-1",
  projectId: "p",
  title: "Title",
  summary: "Summary",
  createdAt: "2026-12-10T09:00:00.000Z",
  readAt: null,
  doneAt: null,
};
const make = (extra: object) => ({ ...base, ...extra }) as unknown as InboxItem;
const ask = (a: object, extra: object = {}) => make({ kind: "approval", ask: a, ...extra });

const questions = [
  {
    id: "q1",
    header: "H",
    question: "Which one?",
    options: [
      { label: "A (Recommended)", description: "a" },
      { label: "B", description: "b" },
    ],
  },
];

describe("inboxAskText", () => {
  it.each([
    [ask({ type: "approve" }), "Let Arthur run this command?", "Allow"],
    [
      ask({ type: "approve-plan", identifier: "YB-1" }),
      "Approve the plan for YB-1?",
      "Approve plan",
    ],
    [ask({ type: "retry-plan", identifier: "YB-1" }), "Plan YB-1 again?", "Plan again"],
    [ask({ type: "merge", number: 7 }), "Merge PR #7?", "Merge"],
    [
      ask({ type: "let-continue", fromBotId: "bot-1", toBotId: "bot-2" }),
      "Can Romane read Arthur's message?",
      "Yes, let it continue",
    ],
    [
      make({ kind: "question", questions, ask: { type: "answer", recommended: { q1: 0 } } }),
      "Which one?",
      "A",
    ],
    [make({ kind: "question", questions, ask: { type: "answer" } }), "Which one?", null],
    [make({ kind: "question" }), "Summary", null],
    [make({ kind: "question", summary: "" }), "Title", null],
  ])("%#", (item, question, primaryLabel) => {
    expect(inboxAskText(mFallback, item, botName)).toEqual({ question, primaryLabel });
  });

  it("names an unknown bot", () => {
    expect(
      inboxAskText(mFallback, ask({ type: "approve" }, { botId: "x" }), botName).question,
    ).toBe("Let a bot run this command?");
  });
});

describe("inboxDecisionText", () => {
  const cont = { type: "let-continue", fromBotId: "bot-1", toBotId: "bot-2" };
  it.each([
    [ask({ type: "merge", number: 7 }, { outcome: "merged" }), "You merged PR #7"],
    [
      make({ kind: "question", ask: { type: "answer" }, outcome: "answered" }),
      "You answered Arthur",
    ],
    [ask(cont, { outcome: "answered" }), "You answered Arthur and Romane"],
    [ask({ type: "approve" }, { outcome: "approved" }), "You let Arthur run the command"],
    [
      ask({ type: "approve-plan", identifier: "YB-1" }, { outcome: "approved" }),
      "You approved the plan for YB-1",
    ],
    [ask({ type: "approve" }, { outcome: "denied" }), "You refused the command"],
    [ask(cont, { outcome: "continued" }), "You let Romane read Arthur's message"],
    [ask(cont, { outcome: "stopped" }), "You stopped Arthur and Romane"],
    [
      ask({ type: "approve-plan", identifier: "YB-1" }, { outcome: "changes-requested" }),
      "You asked for changes to the plan for YB-1",
    ],
    [make({ kind: "approval", outcome: "approved" }), "label:approved"],
    [make({ kind: "approval" }), null],
  ])("%#", (item, text) => {
    expect(inboxDecisionText(mFallback, item, botName, label)).toBe(text);
  });
});
