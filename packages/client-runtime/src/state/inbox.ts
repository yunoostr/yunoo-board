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

export interface InboxState {
  readonly items: ReadonlyArray<InboxItem>;
  /** Topics moving on without the owner: counted, never listed. */
  readonly othersCount: number;
  /** Requests still waiting that their ticket does not show: never listed nor counted. */
  readonly hidden: ReadonlyArray<InboxItem>;
}

/** Items stay newest first, whichever event arrives. */
export function applyInboxEvent(state: InboxState, event: InboxEvent): InboxState {
  switch (event.type) {
    case "snapshot":
      return {
        items: [...event.list.items].sort(newestFirst),
        othersCount: event.list.othersCount,
        hidden: event.list.hidden,
      };
    case "removed":
      return { ...state, items: state.items.filter((item) => item.id !== event.id) };
    case "upserted":
      return {
        ...state,
        items: [...state.items.filter((item) => item.id !== event.item.id), event.item].sort(
          newestFirst,
        ),
      };
    case "others":
      return { ...state, othersCount: event.othersCount };
    case "hidden":
      return { ...state, hidden: event.items };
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
    /** Every item of the environment and the others count, kept current by `inbox.subscribe`. */
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:inbox:list",
      tag: WS_METHODS.inboxSubscribe,
      transform: (events) =>
        events.pipe(
          Stream.scan(
            (): InboxState => ({ items: [], othersCount: 0, hidden: [] }),
            applyInboxEvent,
          ),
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
