import { InboxQuestionItem } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { inboxAskText, inboxQuestionContext, userInputQuestionParts } from "./inboxAsk.ts";

type Question = InboxQuestionItem["questions"][number];

// As ClaudeAdapterV2 maps AskUserQuestion: the question text is its id, so no two are equal.
const claude = (header: string, text: string): Question => ({
  id: text,
  header,
  question: text,
  options: [{ label: "Yes", description: "Yes" }],
});

const decodeQuestionItem = Schema.decodeSync(InboxQuestionItem);

const CONTEXT =
  "COU-875 est mergé (PR #367). Le fil coordinateur et le fil de COU-873 n'existent plus. COU-876 et COU-873 n'ont pas de fil, et aucun ticket Firefox n'est en cours.";

describe("userInputQuestionParts", () => {
  it("keeps a well-filled question and hides its label", () => {
    expect(userInputQuestionParts([claude("Logs", "Je garde 14 jours de logs ?")])).toEqual({
      context: null,
      questions: [
        { id: "Je garde 14 jours de logs ?", title: "Je garde 14 jours de logs ?", context: null },
      ],
    });
  });

  it("shows once the context each question starts with, and asks what follows it", () => {
    const start = `${CONTEXT} Je lance les tickets qui restent ?`;
    const report = `${CONTEXT}\n\nRapport final à Hugo : je l'envoie quand ?`;
    expect(userInputQuestionParts([claude("Tickets", start), claude("Rapport", report)])).toEqual({
      context: CONTEXT,
      questions: [
        { id: start, title: "Je lance les tickets qui restent ?", context: null },
        { id: report, title: "Rapport final à Hugo : je l'envoie quand ?", context: null },
      ],
    });
  });

  it("asks the header when the text is only context", () => {
    const report =
      "Article neuf B004.\n\n- Aperçu : https://countact.fr/preview\n- Questions ouvertes : un rapport ou deux ?\n- Angle : les vérifications.";
    expect(userInputQuestionParts([claude("Je publie B004", report)]).questions[0]).toEqual({
      id: report,
      title: "Je publie B004",
      context: report,
    });
  });

  it("does not take a list item ending with a question mark for the question", () => {
    const report = "Article neuf B004.\n\n- Questions ouvertes : un rapport ou deux ?";
    expect(userInputQuestionParts([claude("Publication", report)]).questions[0]?.title).toBe(
      "Publication",
    );
  });

  it("splits the context of one question from the question at its end", () => {
    const text = `${CONTEXT}\n\nJe lance les tickets qui restent ?`;
    expect(userInputQuestionParts([claude("Tickets", text)]).questions[0]).toEqual({
      id: text,
      title: "Je lance les tickets qui restent ?",
      context: CONTEXT,
    });
  });

  it.each([
    "Do you want to use a cache (e.g. Redis)?",
    "Je garde les logs, p. ex. 14 jours ?",
    "Should I compare Postgres vs. SQLite?",
  ])("keeps a short question whole, abbreviations included: %s", (text) => {
    expect(userInputQuestionParts([claude("Question", text)]).questions[0]).toEqual({
      id: text,
      title: text,
      context: null,
    });
  });

  it("does not end a sentence after an abbreviation in a long line", () => {
    const text = `${CONTEXT} Do you want to use a cache (e.g. Redis), or compare Postgres vs. SQLite first?`;
    expect(userInputQuestionParts([claude("Cache", text)]).questions[0]).toEqual({
      id: text,
      title: "Do you want to use a cache (e.g. Redis), or compare Postgres vs. SQLite first?",
      context: CONTEXT,
    });
  });

  it("keeps a short request without a question mark", () => {
    expect(
      userInputQuestionParts([claude("Cache", "Pick a cache strategy")]).questions[0]?.title,
    ).toBe("Pick a cache strategy");
  });

  it("asks each header when the questions repeat the same text, as Codex allows", () => {
    const parts = userInputQuestionParts([
      { ...claude("Je lance les tickets qui restent ?", CONTEXT), id: "tickets" },
      { ...claude("Rapport final à Hugo", CONTEXT), id: "report" },
    ]);
    expect(parts.context).toBe(CONTEXT);
    expect(parts.questions.map((part) => [part.title, part.context])).toEqual([
      ["Je lance les tickets qui restent ?", null],
      ["Rapport final à Hugo", null],
    ]);
  });

  it("keeps different questions apart", () => {
    expect(
      userInputQuestionParts([
        claude("Cache", "Where to cache?"),
        claude("TTL", "How long?"),
      ]).questions.map((part) => part.title),
    ).toEqual(["Where to cache?", "How long?"]);
  });
});

it("titles an item with the question, not the context the agent put before it", () => {
  const start = `${CONTEXT} Je lance les tickets qui restent ?`;
  const item = decodeQuestionItem({
    id: "i1",
    threadId: "t1",
    botId: null,
    projectId: "p1",
    title: "COU-875",
    summary: "",
    createdAt: "2026-01-01T10:00:00.000Z",
    readAt: null,
    doneAt: null,
    kind: "question",
    requestId: "r1",
    ask: { type: "answer" },
    questions: [claude("Tickets", start), claude("Rapport", `${CONTEXT} Un rapport à Hugo ?`)],
  });
  expect(inboxAskText(item, () => null).question).toBe("Je lance les tickets qui restent ?");
});

describe("inboxQuestionContext", () => {
  const item = (summary: string, questions: ReadonlyArray<Question>) =>
    decodeQuestionItem({
      id: "i2",
      threadId: "t1",
      botId: null,
      projectId: "p1",
      title: "COU-875",
      summary,
      createdAt: "2026-01-01T10:00:00.000Z",
      readAt: null,
      doneAt: null,
      kind: "question",
      requestId: "r1",
      ask: { type: "answer" },
      questions,
    });
  const contextOf = (summary: string, questions: ReadonlyArray<Question>) => {
    const value = item(summary, questions);
    return inboxQuestionContext(value, userInputQuestionParts(value.questions));
  };

  it("drops the question the bot's message ends with, so it shows once", () => {
    const question = claude("Tickets", "Je lance les tickets qui restent ?");
    expect(contextOf(`${CONTEXT}\n\nJe lance les tickets qui restent ?`, [question])).toBe(CONTEXT);
  });

  it("keeps a message that ends with a header used as a label", () => {
    const report = "Article neuf B004.\n\n- Aperçu : https://countact.fr/preview";
    expect(contextOf("Voir les Logs", [claude("Logs", report)])).toBe("Voir les Logs");
  });
});
