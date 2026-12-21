import { type BotId, type InboxItem, type InboxQuestionItem } from "@yunoo/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

const RECOMMENDED_MARK = /\s*\(recommended\)/i;

export const isRecommendedOption = (label: string) => RECOMMENDED_MARK.test(label);

/** The label without the "(Recommended)" mark the agent appends. */
export const optionTitle = (label: string) => label.replace(RECOMMENDED_MARK, "").trim();

type UserInputQuestion = InboxQuestionItem["questions"][number];

/**
 * Agents often fill AskUserQuestion backwards: the question in `header`, a paragraph of context in
 * `question`. `header` then ends with a question mark, and `question` does not read as one line.
 */
const asksInHeader = (question: UserInputQuestion) =>
  question.header.trim().endsWith("?") &&
  (!question.question.trim().endsWith("?") || question.question.includes("\n"));

/** What a question asks, in large type, and the context it came with, shown small. */
export interface UserInputQuestionPart {
  readonly id: string;
  readonly title: string;
  /** Context of this question alone; null when it has none or shares the item's context. */
  readonly context: string | null;
}

export interface UserInputQuestionParts {
  /** Context every question shares, shown once above them. */
  readonly context: string | null;
  readonly questions: ReadonlyArray<UserInputQuestionPart>;
}

/**
 * Which text of each question is the question and which is context. Several questions with the
 * same `question` text share it as context and ask their `header`. A `header` that is only a label
 * ("Logs") is never shown.
 */
export function userInputQuestionParts(
  questions: ReadonlyArray<UserInputQuestion>,
): UserInputQuestionParts {
  const [first] = questions;
  const shared =
    first !== undefined &&
    questions.length > 1 &&
    questions.every((question) => question.question === first.question)
      ? first.question
      : null;
  return {
    context: shared,
    questions: questions.map((question) =>
      shared !== null
        ? { id: question.id, title: question.header, context: null }
        : asksInHeader(question)
          ? { id: question.id, title: question.header, context: question.question }
          : { id: question.id, title: question.question, context: null },
    ),
  };
}

/** The bot's name, or null when it is unknown. */
export type InboxBotName = (botId: BotId | null) => string | null;

/** The question an item asks and the label of its recommended answer, null when it has none. */
export function inboxAskText(item: InboxItem, botName: InboxBotName, resolve: M = mFallback) {
  const bot = (id: BotId | null) => botName(id) ?? resolve(msg`a bot`);
  const ask = item.ask;
  if (ask === undefined) return { question: item.summary || item.title, primaryLabel: null };
  switch (ask.type) {
    case "answer": {
      const questions = item.kind === "question" ? item.questions : [];
      const recommended = ask.recommended;
      const first = questions[0];
      const option =
        first !== undefined &&
        recommended !== undefined &&
        questions.every((q) => q.id in recommended)
          ? first.options[recommended[first.id]?.[0] ?? -1]
          : undefined;
      return {
        question:
          userInputQuestionParts(questions).questions[0]?.title ?? (item.summary || item.title),
        primaryLabel: option === undefined ? null : optionTitle(option.label),
      };
    }
    case "approve":
      return {
        question: resolve(msg`Let ${{ bot: bot(item.botId) }} run this command?`),
        primaryLabel: resolve(msg`Allow`),
      };
    case "approve-plan":
      return {
        question: resolve(msg`Approve the plan for ${{ identifier: ask.identifier }}?`),
        primaryLabel: resolve(msg`Approve plan`),
      };
    case "retry-plan":
      return {
        question: resolve(msg`Plan ${{ identifier: ask.identifier }} again?`),
        primaryLabel: resolve(msg`Plan again`),
      };
    case "merge":
      return {
        question: resolve(msg`Merge PR #${{ number: ask.number }}?`),
        primaryLabel: resolve(msg`Merge`),
      };
    case "let-continue":
      return {
        question: resolve(
          msg`Can ${{ to: bot(ask.toBotId) }} read the message sent by ${{ from: bot(ask.fromBotId) }}?`,
        ),
        primaryLabel: resolve(msg`Yes, let it continue`),
      };
  }
}
