import type { InboxQuestionItem } from "@yunoo/contracts";

import { userInputQuestionParts } from "./inboxAsk.ts";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
  resolvePendingUserInputAnswer,
} from "./pendingUserInput.ts";
import { seedUserInputDraftAnswers } from "./threadRequests.ts";

// A bot's questions, answered one after the other on its row over the message field.

type Questions = InboxQuestionItem["questions"];
type Question = Questions[number];
type Answers = Readonly<Record<string, PendingUserInputDraftAnswer>>;

/** What the person began to answer. */
export interface BotAnswerDraft {
  readonly answers: Answers;
  readonly index: number;
  /** The person writes their own answer instead of picking one. */
  readonly writing: boolean;
}

/** An answer that fits on a button: it says nothing more than its label. */
const CHIP_LENGTH = 32;
const isShort = ({ label, description, preview }: Question["options"][number]) =>
  label.length <= CHIP_LENGTH && (description === "" || description === label) && !preview;

/** The question to show, and what is answered so far; null when the bot asks nothing. */
export function botQuestionStep(questions: Questions, draft: BotAnswerDraft | undefined) {
  const index = Math.min(draft?.index ?? 0, questions.length - 1);
  const question = questions[index];
  if (question === undefined) return null;
  const answers: Answers = seedUserInputDraftAnswers(questions, { ...draft?.answers });
  const answer = answers[question.id];
  const mayWrite = question.allowCustomAnswer !== false;
  const parts = userInputQuestionParts(questions);
  const part = parts.questions[index];
  return {
    question,
    index,
    isLast: index === questions.length - 1,
    answers,
    answer,
    written: answer?.customAnswer ?? "",
    mayWrite,
    writing: mayWrite && (draft?.writing ?? question.options.length === 0),
    title: part?.title ?? question.question,
    context: [parts.context, part?.context ?? null].filter((text) => text !== null).join("\n\n"),
    /** Every answer fits on a button of its own, and one press gives it. */
    chips: !question.multiSelect && question.options.every(isShort),
    options: question.options.map((option) => {
      const value = option.value ?? option.label;
      return {
        option,
        value,
        selected: isPendingUserInputOptionSelected(question, answer, value),
      };
    }),
    /** Whether several picks make an answer. */
    answered: resolvePendingUserInputAnswer(question, answer) !== null,
  };
}

export type BotQuestionStep = NonNullable<ReturnType<typeof botQuestionStep>>;

/**
 * What follows once the person gave `answer` to the question shown: the next one, one they left
 * empty, or all the answers to send.
 */
export function afterBotAnswer(
  questions: Questions,
  step: BotQuestionStep,
  answer: PendingUserInputDraftAnswer,
):
  | { readonly type: "ask"; readonly draft: BotAnswerDraft }
  | {
      readonly type: "send";
      readonly answers: NonNullable<ReturnType<typeof buildPendingUserInputAnswers>>;
    }
  | null {
  const answers = { ...step.answers, [step.question.id]: answer };
  if (!step.isLast)
    return { type: "ask", draft: { answers, index: step.index + 1, writing: false } };
  const complete = buildPendingUserInputAnswers(questions, answers);
  if (complete !== null) return { type: "send", answers: complete };
  const missing = questions.findIndex(
    (entry) =>
      entry.required !== false && resolvePendingUserInputAnswer(entry, answers[entry.id]) === null,
  );
  return missing < 0 ? null : { type: "ask", draft: { answers, index: missing, writing: false } };
}
