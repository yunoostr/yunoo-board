import { useMessages } from "gt-react";

import {
  type InboxBotName,
  inboxAskText,
  inboxDecisionText,
  inboxReadyContext,
  inboxReplyPlaceholder,
} from "@yunoo/client-runtime/state/inbox";
import type { InboxItem } from "@yunoo/contracts";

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
  return inboxDecisionText(item, botName, useMessages());
}
