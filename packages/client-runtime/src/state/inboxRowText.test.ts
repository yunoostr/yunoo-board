import { InboxItem } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { inboxRowText } from "./inboxAsk.ts";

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
