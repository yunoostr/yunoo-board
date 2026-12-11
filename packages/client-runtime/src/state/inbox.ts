import { type InboxEvent, type InboxItem, isInboxUpdate, WS_METHODS } from "@yunoo/contracts";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const newestFirst = (left: InboxItem, right: InboxItem) =>
  right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id);

/** Items stay newest first, whichever event arrives. */
export function applyInboxEvent(
  items: ReadonlyArray<InboxItem>,
  event: InboxEvent,
): ReadonlyArray<InboxItem> {
  switch (event.type) {
    case "snapshot":
      return [...event.list.items].sort(newestFirst);
    case "removed":
      return items.filter((item) => item.id !== event.id);
    case "upserted":
      return [...items.filter((item) => item.id !== event.item.id), event.item].sort(newestFirst);
  }
}

/** The decisions still waiting: what the page lists, and what `inboxBadgeCount` counts. */
export const pendingInboxItems = (items: ReadonlyArray<InboxItem>) =>
  items.filter((item) => item.doneAt === null && !isInboxUpdate(item));

/** What happened without waiting for a decision, newest first. */
export const inboxUpdates = (items: ReadonlyArray<InboxItem>) => items.filter(isInboxUpdate);

/** The decisions already taken, the latest first. */
export const doneInboxItems = (items: ReadonlyArray<InboxItem>) =>
  items
    .filter((item) => item.doneAt !== null && !isInboxUpdate(item))
    .sort((left, right) => (right.doneAt ?? "").localeCompare(left.doneAt ?? ""));

export function createInboxEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Every item of the environment, kept current by `inbox.subscribe`. */
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:inbox:list",
      tag: WS_METHODS.inboxSubscribe,
      transform: (events) =>
        events.pipe(
          Stream.scan((): ReadonlyArray<InboxItem> => [], applyInboxEvent),
          // The server sends the whole list first; the empty seed is not a state of its own.
          Stream.drop(1),
        ),
    }),
    markRead: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:inbox:mark-read",
      tag: WS_METHODS.inboxMarkRead,
    }),
    markDone: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:inbox:mark-done",
      tag: WS_METHODS.inboxMarkDone,
    }),
    /** Continue, stop, or answer an exchange two bots paused at their message limit. */
    decideBetweenBots: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:inbox:decide-between-bots",
      tag: WS_METHODS.botsDecideExchange,
    }),
    /** Approve the plan a bot posted on its issue, or ask for changes. */
    decideIssuePlan: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:inbox:decide-issue-plan",
      tag: WS_METHODS.yunooIssuesDecidePlan,
    }),
  };
}
