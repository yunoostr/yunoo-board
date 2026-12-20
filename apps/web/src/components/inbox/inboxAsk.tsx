import { msg, useMessages, type M } from "gt-react";

import {
  type InboxBotName,
  inboxAskText,
  inboxReadyContext,
  inboxReplyPlaceholder,
} from "@yunoo/client-runtime/state/inbox";
import type { BotId, InboxItem } from "@yunoo/contracts";

import { useInboxOutcomeLabel } from "./inboxKind";

const itemNumber = (item: InboxItem) => (item.kind === "pr-ready" ? item.pullRequest.number : null);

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
  return inboxAskText(item, botName, useMessages());
}

export function useInboxReplyPlaceholder(item: InboxItem, botName: InboxBotName) {
  return inboxReplyPlaceholder(item, botName, useMessages());
}

/** @public The context sentence of a ready pull request. */
export function useInboxReadyContext(number: number, mergeFailure?: string) {
  return inboxReadyContext(number, mergeFailure, useMessages());
}

/** @public used by Done in the next M2 issues */
export function useInboxDecisionText(item: InboxItem, botName: InboxBotName) {
  const m = useMessages();
  return inboxDecisionText(m, item, botName, useInboxOutcomeLabel());
}
