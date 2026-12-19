import { describe, expect, it } from "vite-plus/test";
import { mFallback } from "gt-react";

import type { InboxItem } from "@yunoo/contracts";

import frCatalog from "../../i18n/translations/fr.json";
import { inboxAskText } from "@yunoo/client-runtime/state/inbox";
import { inboxDecisionText } from "./inboxAsk";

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
      "Can Romane read the message sent by Arthur?",
      "Yes, let it continue",
    ],
    [
      make({ kind: "question", questions, ask: { type: "answer", recommended: { q1: [0] } } }),
      "Which one?",
      "A",
    ],
    [make({ kind: "question", questions, ask: { type: "answer" } }), "Which one?", null],
    [make({ kind: "question" }), "Summary", null],
    [make({ kind: "question", summary: "" }), "Title", null],
  ])("%#", (item, question, primaryLabel) => {
    expect(inboxAskText(item, botName, mFallback)).toEqual({ question, primaryLabel });
  });

  it("names an unknown bot", () => {
    expect(
      inboxAskText(ask({ type: "approve" }, { botId: "x" }), botName, mFallback).question,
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
    [ask(cont, { outcome: "continued" }), "You let Romane read the message sent by Arthur"],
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

describe("French catalog", () => {
  type Node = string | ReadonlyArray<Node>;
  // A catalog value is text with `["name"]` placeholders; render it with sample values.
  const render = (node: Node, values: Record<string, string>): string =>
    typeof node === "string"
      ? node
      : !Array.isArray(node)
        ? ""
        : node.length === 1 && typeof node[0] === "string"
          ? (values[node[0]] ?? "")
          : node.map((part) => render(part, values)).join("");
  const sentences = Object.values(frCatalog)
    .flatMap((value) => (typeof value === "string" || Array.isArray(value) ? [value as Node] : []))
    .map((value) =>
      render(value, {
        bot: "Arthur",
        to: "Romane",
        from: "Arthur",
        identifier: "YB-1",
        number: "7",
      }),
    );

  it.each([
    "Laisser Arthur lancer cette commande ?",
    "Romane peut lire le message envoyé par Arthur ?",
    "Tu as laissé Romane lire le message envoyé par Arthur",
    "Tu as mergé la PR #7",
    "Tu as répondu à Arthur et Romane",
    "Tu as demandé des changements au plan de YB-1",
  ])("%s", (sentence) => {
    expect(sentences).toContain(sentence);
  });
});
