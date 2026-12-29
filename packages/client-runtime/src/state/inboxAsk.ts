import { type BotId, type InboxItem, type InboxQuestionItem } from "@yunoo/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";

import { appCallName } from "./appCallText.ts";

const RECOMMENDED_MARK = /\s*\(recommended\)/i;

export const isRecommendedOption = (label: string) => RECOMMENDED_MARK.test(label);

/** The label without the "(Recommended)" mark the agent appends. */
export const optionTitle = (label: string) => label.replace(RECOMMENDED_MARK, "").trim();

/** The fields of a question to the user that say what it asks: inbox items and thread cards alike. */
interface UserInputQuestionText {
  readonly id: string;
  readonly header: string;
  readonly question: string;
}

/** What a question asks, in large type, and the context it came with, shown small. */
export interface UserInputQuestionPart {
  readonly id: string;
  readonly title: string;
  /** Markdown: context of this question alone; null when it has none. */
  readonly context: string | null;
}

export interface UserInputQuestionParts {
  /** Markdown: the context every question starts with, shown once above them. */
  readonly context: string | null;
  readonly questions: ReadonlyArray<UserInputQuestionPart>;
}

const SENTENCE_END = /[.!?…](?=\s)|\n/g;
/** A word whose dot does not end a sentence: "e.g.", "i.e.", "vs.", "p. ex.", an initial. */
const ABBREVIATION = /(?:^|[\s(])(?:\p{L}|e\.g|i\.e|vs|ex|etc|cf|approx|resp|env)$/iu;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
/** A last line this short that ends with "?" is the question as a whole. */
const SHORT_QUESTION = 160;

/** Where each sentence of a text ends: after `.`, `!`, `?` or `…` and a space, or at a line break. */
function sentenceEnds(text: string): ReadonlyArray<number> {
  return Array.from(text.matchAll(SENTENCE_END), (match) => match.index)
    .filter((index) => text[index] !== "." || !ABBREVIATION.test(text.slice(0, index)))
    .map((index) => index + 1);
}

/** The leading sentences all texts share, or "" when they share none. */
function sharedLead(texts: ReadonlyArray<string>): string {
  const [first, ...others] = texts;
  if (first === undefined || others.length === 0) return "";
  let length = 0;
  while (
    length < first.length &&
    others.every((text) => text.length > length && text[length] === first[length])
  ) {
    length += 1;
  }
  if (others.every((text) => text.length === length) && length === first.length) return first;
  // Back to the end of the last whole sentence.
  const end = sentenceEnds(first.slice(0, length + 1)).findLast((index) => index <= length);
  return first.slice(0, end ?? 0);
}

/**
 * The question in a text and the context before it. The question is the text's last line when it
 * asks something and is not a list item; of a long line, only its last sentence. A text that asks
 * nothing is context, and the header names the question.
 */
function splitQuestion(
  text: string,
  header: string,
): { readonly title: string; readonly context: string | null } {
  const body = text.trim();
  if (body === "") return { title: header, context: null };
  const lineStart = body.lastIndexOf("\n") + 1;
  const line = body.slice(lineStart);
  const start =
    line.length <= SHORT_QUESTION
      ? 0
      : (sentenceEnds(line).findLast((index) => index < line.length) ?? 0);
  const last = line.slice(start).trim();
  const before = (body.slice(0, lineStart) + line.slice(0, start)).trim();
  if (!LIST_ITEM.test(line) && last.endsWith("?")) {
    return { title: last, context: before === "" ? null : before };
  }
  // A short line that asks without a question mark ("Pick a cache strategy").
  if (lineStart === 0 && body.length <= SHORT_QUESTION) return { title: body, context: null };
  return { title: header, context: body };
}

/**
 * Which text of each question is the question and which is context. Agents put context in
 * `question`, sometimes the same paragraphs ahead of every question, and the question itself in
 * `header` or after the context. The shared paragraphs show once; a `header` that is only a label
 * ("Logs") is never shown.
 */
export function userInputQuestionParts(
  questions: ReadonlyArray<UserInputQuestionText>,
): UserInputQuestionParts {
  const shared = sharedLead(questions.map((question) => question.question.trim()));
  return {
    context: shared.trim() === "" ? null : shared.trim(),
    questions: questions.map((question) => ({
      id: question.id,
      ...splitQuestion(question.question.trim().slice(shared.length), question.header),
    })),
  };
}

/**
 * The context shown once above a bot's questions, in Markdown: what the bot wrote just before
 * asking, then what every question starts with. Null when there is none.
 */
export function inboxQuestionContext(
  item: InboxQuestionItem,
  parts: UserInputQuestionParts,
): string | null {
  // A bot often ends its message with the question it then asks: it shows once, as the question.
  const asked = [
    ...parts.questions.map((part) => part.title),
    ...item.questions.map((question) => question.question.trim()),
  ].sort((a, b) => b.length - a.length);
  const summary = item.summary.trim();
  // Only a question: a header such as "Logs" may end a sentence of the message.
  const repeated = asked.find((text) => text.endsWith("?") && summary.endsWith(text));
  // An item built before the server kept the bot's message has the first question as summary:
  // nothing of it stays.
  const message = (repeated === undefined ? summary : summary.slice(0, -repeated.length)).trim();
  const context = [message === "" ? null : message, parts.context]
    .filter((text) => text !== null)
    .join("\n\n");
  return context === "" ? null : context;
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
        question:
          item.kind === "approval" && item.appCall !== undefined
            ? resolve(
                msg`Let ${{ bot: appCallName(item.appCall.bot.name, resolve) }} use ${{ app: appCallName(item.appCall.app.name, resolve) }}?`,
              )
            : resolve(msg`Let ${{ bot: bot(item.botId) }} run this command?`),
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

/**
 * A row of the inbox list: what the item asks, then an excerpt of what the bot wrote around it,
 * both as plain text. The excerpt is empty when the bot wrote nothing more than the question.
 */
export function inboxRowText(item: InboxItem, question: string) {
  if (item.kind === "task-done" && item.result.trim() !== "" && question === item.summary) {
    // The server cuts a long first line, maybe inside a link: read the report itself.
    const report = item.result.trim();
    const lineEnd = report.indexOf("\n");
    const title = markdownExcerpt(lineEnd === -1 ? report : report.slice(0, lineEnd));
    // A report that opens with a code block or a rule has no first line to read.
    if (title === "") return { title: item.title, excerpt: markdownExcerpt(report) };
    return {
      title,
      excerpt: lineEnd === -1 ? "" : markdownExcerpt(report.slice(lineEnd + 1)),
    };
  }
  const title = markdownExcerpt(question) || item.title;
  // A question's excerpt is the context its page shows: around all questions, then the first's own.
  const parts = item.kind === "question" ? userInputQuestionParts(item.questions) : null;
  const context =
    item.kind === "question" && parts !== null
      ? [inboxQuestionContext(item, parts), parts.questions[0]?.context ?? null]
          .filter((text) => text !== null)
          .join("\n\n")
      : // The card says what an app is sent; its text for older clients is not a sentence to read.
        item.kind === "approval" && item.appCall !== undefined
        ? ""
        : item.summary;
  const body = markdownExcerpt(context);
  return { title, excerpt: body === title ? "" : body };
}

/**
 * The heading of an item's page, in plain text. A report reads under its title: its summary is
 * its first line, cut by the server, and the report below shows it whole.
 */
export function inboxReportHeading(item: InboxItem, question: string) {
  return item.kind === "task-done" && item.result.trim() !== ""
    ? item.title
    : markdownExcerpt(question);
}
