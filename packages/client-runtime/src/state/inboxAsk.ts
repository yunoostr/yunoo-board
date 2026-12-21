import { type BotId, type InboxItem } from "@yunoo/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";

const RECOMMENDED_MARK = /\s*\(recommended\)/i;

export const isRecommendedOption = (label: string) => RECOMMENDED_MARK.test(label);

/** The label without the "(Recommended)" mark the agent appends. */
export const optionTitle = (label: string) => label.replace(RECOMMENDED_MARK, "").trim();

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
        question: first?.question ?? (item.summary || item.title),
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

/**
 * A row of the inbox list: what the item asks, then an excerpt of what the bot wrote around it,
 * both as plain text. The excerpt is empty when the bot wrote nothing more than the question.
 */
export function inboxRowText(item: InboxItem, question: string) {
  const title = markdownExcerpt(question);
  // A report's summary is its first line: the excerpt goes on with the rest.
  const body = markdownExcerpt(item.kind === "task-done" ? item.result : item.summary);
  const excerpt = body.startsWith(title) ? body.slice(title.length).trim() : body;
  return { title, excerpt };
}
