import { msg, useMessages, type M } from "gt-react";

import type { BotId, InboxItem } from "@yunoo/contracts";

import { optionTitle } from "./inbox.logic";
import { useInboxOutcomeLabel } from "./inboxKind";

/** The bot's name, or null when it is unknown. */
export type InboxBotName = (botId: BotId | null) => string | null;

const itemNumber = (item: InboxItem) => (item.kind === "pr-ready" ? item.pullRequest.number : null);

export function inboxAskText(m: M, item: InboxItem, botName: InboxBotName) {
  const bot = (id: BotId | null) => botName(id) ?? m(msg`a bot`);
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
        question: m(msg`Let ${{ bot: bot(item.botId) }} run this command?`),
        primaryLabel: m(msg`Allow`),
      };
    case "approve-plan":
      return {
        question: m(msg`Approve the plan for ${{ identifier: ask.identifier }}?`),
        primaryLabel: m(msg`Approve plan`),
      };
    case "retry-plan":
      return {
        question: m(msg`Plan ${{ identifier: ask.identifier }} again?`),
        primaryLabel: m(msg`Plan again`),
      };
    case "merge":
      return {
        question: m(msg`Merge PR #${{ number: ask.number }}?`),
        primaryLabel: m(msg`Merge`),
      };
    case "let-continue":
      return {
        question: m(
          msg`Can ${{ to: bot(ask.toBotId) }} read the message sent by ${{ from: bot(ask.fromBotId) }}?`,
        ),
        primaryLabel: m(msg`Yes, let it continue`),
      };
  }
}

/** The hint of the Reply field: who the owner answers. */
function inboxReplyPlaceholder(m: M, item: InboxItem, botName: InboxBotName) {
  const bot = (id: BotId | null) => botName(id) ?? m(msg`a bot`);
  return item.ask?.type === "let-continue"
    ? m(
        msg`Your reply to ${{ from: bot(item.ask.fromBotId) }} and ${{ to: bot(item.ask.toBotId) }}`,
      )
    : m(msg`Your reply to ${{ bot: bot(item.botId) }}`);
}

/** The sentence of a decision already taken, or null for an open item. */
export function inboxDecisionText(
  m: M,
  item: InboxItem,
  botName: InboxBotName,
  outcomeLabel: (outcome: NonNullable<InboxItem["outcome"]>) => string,
): string | null {
  const outcome = item.outcome;
  if (outcome === undefined) return null;
  const ask = item.ask;
  if (ask === undefined) return outcomeLabel(outcome);
  const bot = (id: BotId | null) => botName(id) ?? m(msg`a bot`);
  const pair =
    ask.type === "let-continue" ? { from: bot(ask.fromBotId), to: bot(ask.toBotId) } : null;
  switch (outcome) {
    case "merged": {
      const number = ask.type === "merge" ? ask.number : itemNumber(item);
      return number === null ? outcomeLabel(outcome) : m(msg`You merged PR #${{ number }}`);
    }
    case "answered":
      return pair === null
        ? m(msg`You answered ${{ bot: bot(item.botId) }}`)
        : m(msg`You answered ${{ from: pair.from }} and ${{ to: pair.to }}`);
    case "approved":
      return ask.type === "approve-plan"
        ? m(msg`You approved the plan for ${{ identifier: ask.identifier }}`)
        : m(msg`You let ${{ bot: bot(item.botId) }} run the command`);
    case "denied":
      return m(msg`You refused the command`);
    case "continued":
      return pair === null
        ? outcomeLabel(outcome)
        : m(msg`You let ${{ to: pair.to }} read the message sent by ${{ from: pair.from }}`);
    case "stopped":
      return pair === null
        ? outcomeLabel(outcome)
        : m(msg`You stopped ${{ from: pair.from }} and ${{ to: pair.to }}`);
    case "changes-requested":
      return ask.type === "approve-plan" || ask.type === "retry-plan"
        ? m(msg`You asked for changes to the plan for ${{ identifier: ask.identifier }}`)
        : outcomeLabel(outcome);
  }
}

/** @public used by the list, the reading pane and Done in the next M2 issues */
export function useInboxAskText(item: InboxItem, botName: InboxBotName) {
  return inboxAskText(useMessages(), item, botName);
}

export function useInboxReplyPlaceholder(item: InboxItem, botName: InboxBotName) {
  return inboxReplyPlaceholder(useMessages(), item, botName);
}

/** @public The context sentence of a ready pull request. */
export function useInboxReadyContext(number: number, mergeFailure?: string) {
  const m = useMessages();
  return mergeFailure === undefined
    ? m(msg`Review is approved on the last commit of PR #${{ number }} and checks pass.`)
    : m(msg`The bot could not merge PR #${{ number }} alone: ${{ reason: mergeFailure }}`);
}

/** @public used by Done in the next M2 issues */
export function useInboxDecisionText(item: InboxItem, botName: InboxBotName) {
  const m = useMessages();
  return inboxDecisionText(m, item, botName, useInboxOutcomeLabel());
}
