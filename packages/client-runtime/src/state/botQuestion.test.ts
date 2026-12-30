import type { InboxQuestionItem } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { afterBotAnswer, type BotAnswerDraft, botQuestionStep } from "./botQuestion.ts";

type Question = InboxQuestionItem["questions"][number];
const choice = (label: string, description = "") => ({ label, description });
const ask = (id: string, extra: Partial<Question> = {}): Question => ({
  id,
  header: "Question",
  question: `The question ${id}?`,
  options: [choice("Yes"), choice("No")],
  ...extra,
});
const step = (questions: ReadonlyArray<Question>, draft?: BotAnswerDraft) => {
  const found = botQuestionStep(questions, draft);
  if (found === null) throw new Error("Nothing is asked");
  return found;
};

describe("botQuestionStep", () => {
  it("has nothing to show for a bot that asks nothing", () => {
    expect(botQuestionStep([], undefined)).toBeNull();
  });

  it("offers one-press answers only when each says no more than its label", () => {
    expect(step([ask("a")]).chips).toBe(true);
    expect(step([ask("a", { multiSelect: true })]).chips).toBe(false);
    const explained = ask("a", { options: [choice("Yes", "Prints today"), choice("No")] });
    expect(step([explained]).chips).toBe(false);
    const long = ask("a", { options: [choice("Yes, and print it on both sides today")] });
    expect(step([long]).chips).toBe(false);
  });

  it("opens the field at once when no answer is offered, and never when none may be written", () => {
    expect(step([ask("a", { options: [] })]).writing).toBe(true);
    expect(step([ask("a")]).writing).toBe(false);
    const closed = step([ask("a", { allowCustomAnswer: false })], {
      answers: {},
      index: 0,
      writing: true,
    });
    expect([closed.mayWrite, closed.writing]).toEqual([false, false]);
  });

  it("stays on a question that exists when the bot asks fewer than the draft knew", () => {
    expect(step([ask("a")], { answers: {}, index: 3, writing: false }).question.id).toBe("a");
  });
});

describe("afterBotAnswer", () => {
  const two = [ask("a"), ask("b")];

  it("asks the next question, then sends every answer together", () => {
    const next = afterBotAnswer(two, step(two), { selectedOptionValues: ["Yes"] });
    if (next?.type !== "ask") throw new Error("Expected the next question");
    expect(step(two, next.draft).question.id).toBe("b");
    expect(afterBotAnswer(two, step(two, next.draft), { customAnswer: "Later" })).toEqual({
      type: "send",
      answers: { a: "Yes", b: "Later" },
    });
  });

  it("goes back to a question left without an answer instead of sending half of them", () => {
    const last = step(two, { answers: {}, index: 1, writing: false });
    const back = afterBotAnswer(two, last, { selectedOptionValues: ["No"] });
    expect(back).toMatchObject({ type: "ask", draft: { index: 0 } });
  });
});
