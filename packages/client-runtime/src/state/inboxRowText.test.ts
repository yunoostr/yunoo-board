import { InboxItem } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";

import { inboxAskText, inboxReportHeading, inboxRowText } from "./inboxAsk.ts";

const decode = Schema.decodeSync(InboxItem);
const base = {
  id: "i1",
  threadId: "t1",
  botId: null,
  projectId: "p1",
  title: "Bilan 2026-12-21",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
};
const REPORT =
  "Article neuf B004 : « Vérifications ERP ».\n\n- Aperçu : https://countact.fr/fr/blog/preview/erp\n- Angle : la SERP donne déjà le tableau.";

it("follows a report's first line with the rest, as plain text", () => {
  const item = decode({
    ...base,
    kind: "task-done",
    summary: "Article neuf B004 : « Vérifications ERP ».",
    result: REPORT,
  });
  expect(inboxRowText(item, item.summary)).toEqual({
    title: "Article neuf B004 : « Vérifications ERP ».",
    excerpt: "Aperçu : countact.fr Angle : la SERP donne déjà le tableau.",
  });
});

it("shows the question alone when the bot wrote nothing around it", () => {
  const item = decode({
    ...base,
    kind: "question",
    summary: "Je garde 14 jours de logs ?",
    requestId: "r1",
    questions: [],
  });
  expect(inboxRowText(item, "Je garde 14 jours de logs ?")).toEqual({
    title: "Je garde 14 jours de logs ?",
    excerpt: "",
  });
});

it("gives the context of a question as its excerpt", () => {
  const item = decode({
    ...base,
    kind: "question",
    summary: REPORT,
    requestId: "r1",
    questions: [],
  });
  expect(inboxRowText(item, "Je publie **B004** ?").title).toBe("Je publie B004 ?");
  expect(inboxRowText(item, "Je publie B004 ?").excerpt).toContain("Aperçu : countact.fr Angle");
});

it("reads a report whose first line the server cut, even inside a link", () => {
  const first = `Article neuf B004 : ${"les vérifications périodiques d'un ERP, ".repeat(4)}voir [l'aperçu](https://countact.fr/fr/blog/preview/erp).`;
  expect(first.length).toBeGreaterThan(200);
  const item = decode({
    ...base,
    kind: "task-done",
    // As the server clips the summary: 199 characters and an ellipsis.
    summary: `${first.slice(0, 199)}…`,
    result: `${first}\n\n- Angle : la SERP donne déjà le tableau.`,
  });
  const row = inboxRowText(item, item.summary);
  expect(row.title).toBe(markdownExcerpt(first));
  expect(row.title).toContain("voir l'aperçu.");
  expect(row.title).not.toContain("](");
  expect(row.excerpt).toBe("Angle : la SERP donne déjà le tableau.");
});

it("heads a report's page with its title and any other page with its question in plain text", () => {
  const report = decode({
    ...base,
    kind: "task-done",
    summary: "**B004**…",
    result: "**B004** is out.",
  });
  const question = decode({
    ...base,
    kind: "question",
    summary: "",
    requestId: "r1",
    questions: [],
  });
  expect(inboxReportHeading(report, report.summary)).toBe("Bilan 2026-12-21");
  expect(inboxReportHeading(question, "Do I publish **B004** on www.acme.dev?")).toBe(
    "Do I publish B004 on acme.dev?",
  );
});

it("lists a question as the real question, then the context its page shows", () => {
  const context = "COU-875 is merged (PR #367). No Firefox ticket is running.";
  // As ClaudeAdapterV2 maps AskUserQuestion: the question text is its id.
  const start = `${context}\n\nDo I start the remaining tickets?`;
  const item = decode({
    ...base,
    kind: "question",
    summary: "Where things stand: **COU-876** has no thread.\n\nDo I start the remaining tickets?",
    requestId: "r1",
    ask: { type: "answer" },
    questions: [
      {
        id: start,
        header: "Tickets",
        question: start,
        options: [{ label: "Yes", description: "Yes" }],
      },
    ],
  });
  expect(inboxRowText(item, inboxAskText(item, () => null).question)).toEqual({
    title: "Do I start the remaining tickets?",
    // The bot's message, then the context the question carries before it.
    excerpt:
      "Where things stand: COU-876 has no thread. COU-875 is merged (PR #367). No Firefox ticket is running.",
  });
});

describe("a question whose context sits in its text", () => {
  const ask = (header: string, text: string) =>
    decode({
      ...base,
      kind: "question",
      summary: "",
      requestId: "r1",
      ask: { type: "answer" },
      // As ClaudeAdapterV2 maps AskUserQuestion: the question text is its id.
      questions: [
        { id: text, header, question: text, options: [{ label: "Oui", description: "Oui" }] },
      ],
    });
  const row = (item: InboxItem) => inboxRowText(item, inboxAskText(item, () => null).question);

  it("lists the question at the end of the report, then the report", () => {
    expect(row(ask("Publication", `${REPORT}\n\nJe publie B004 ?`))).toEqual({
      title: "Je publie B004 ?",
      excerpt: markdownExcerpt(REPORT),
    });
  });

  it("lists the question in header, then the report in its text", () => {
    expect(row(ask("Je publie B004 ?", REPORT))).toEqual({
      title: "Je publie B004 ?",
      excerpt: markdownExcerpt(REPORT),
    });
  });
});

it.each(["```\nnpm run build\n```\n\nThe build passes.", "---\n\nThe build passes."])(
  "titles a report that opens with no line to read with the item's title: %s",
  (result) => {
    const item = decode({
      ...base,
      kind: "task-done",
      summary: result.split("\n")[0] ?? "",
      result,
    });
    expect(inboxRowText(item, item.summary).title).toBe("Bilan 2026-12-21");
  },
);
