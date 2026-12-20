import { useAtomValue } from "@effect/atom-react";
import {
  type InboxBotName,
  createInboxEnvironmentAtoms,
  createMergedInboxAtom,
  findInboxItem,
  findInboxItemForThread,
  unpublishedDecisions,
  withSentDecisions,
} from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentId, InboxItem, ThreadId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";
import { botEnvironment } from "./bots";
import { inboxDecision as decisionStore, sentDecisionsAtom } from "./inbox-decision";
import { environmentIdsAtom } from "./presentation";

export const inboxEnvironment = createInboxEnvironmentAtoms(connectionAtomRuntime);

/** What one environment's server holds. */
const serverListAtom = (environmentId: EnvironmentId) =>
  inboxEnvironment.list({ environmentId, input: {} });

/** The list of one environment, the decisions just sent reading as done before the server confirms. */
const listWithSentDecisionsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const sent = get(sentDecisionsAtom);
    return AsyncResult.map(get(serverListAtom(environmentId)), (state) => ({
      ...state,
      items: withSentDecisions(environmentId, state.items, sent),
    }));
  }).pipe(Atom.withLabel(`mobile-inbox-list:${environmentId}`)),
);

const inboxAtom = createMergedInboxAtom({
  environmentIdsAtom,
  listAtom: listWithSentDecisionsAtom,
});

const serverListsAtom = Atom.make((get) =>
  get(environmentIdsAtom).flatMap((environmentId) => {
    const state = AsyncResult.getOrElse(get(serverListAtom(environmentId)), () => null);
    return state === null ? [] : [{ environmentId, items: state.items }];
  }),
).pipe(Atom.withLabel("mobile-inbox-server-lists"));

/** Decisions waiting, updates and decisions taken, over every environment; the badge counts the decisions. */
export function useInbox() {
  const { items, updates, done, othersCount, badgeCount, offlineEnvironmentIds } =
    useAtomValue(inboxAtom);
  return { pending: items, updates, done, othersCount, badgeCount, offlineEnvironmentIds };
}

export function useInboxItem(environmentId: EnvironmentId, itemId: InboxItem["id"]) {
  return findInboxItem(useAtomValue(inboxAtom), environmentId, itemId);
}

/** The decision of a thread still waiting on the owner. */
export function useInboxItemForThread(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
) {
  return useAtomValue(inboxAtom, (inbox) =>
    environmentId === null || threadId === null
      ? null
      : findInboxItemForThread(inbox, environmentId, threadId),
  );
}

/** True when the machine dropped: its items are the last list it sent, and nothing reaches it. */
export function useInboxEnvironmentOffline(environmentId: EnvironmentId) {
  return useAtomValue(inboxAtom, ({ offlineEnvironmentIds }) =>
    offlineEnvironmentIds.includes(environmentId),
  );
}

/** The names of the bots of one environment, as the question of an item words them. */
export function useInboxBotName(environmentId: EnvironmentId): InboxBotName {
  const bots = AsyncResult.getOrElse(
    useAtomValue(botEnvironment.list({ environmentId, input: {} })),
    () => [],
  );
  return (botId) => (botId === null ? null : (bots.find((bot) => bot.id === botId)?.name ?? null));
}

let pruning = false;
/** Once the server publishes a decision it replaces the provisional one: forget the latter. */
function pruneSentDecisionsWhenPublished() {
  if (pruning) return;
  pruning = true;
  appAtomRegistry.subscribe(serverListsAtom, (lists) => {
    const sent = appAtomRegistry.get(sentDecisionsAtom);
    const kept = unpublishedDecisions(lists, sent);
    if (kept.length !== sent.length) appAtomRegistry.set(sentDecisionsAtom, kept);
  });
}

/** See `inboxDecision` in `inbox-decision.ts`; the first answer also starts the pruning. */
export const inboxDecision = (environmentId: EnvironmentId, item: InboxItem) =>
  decisionStore(environmentId, item, pruneSentDecisionsWhenPublished);
