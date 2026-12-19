import { useAtomValue } from "@effect/atom-react";
import { createBotEnvironmentAtoms } from "@yunoo/client-runtime/state/bots";
import {
  type InboxBotName,
  type InboxDraft,
  type SentInboxDecision,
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
import { environmentIdsAtom } from "./presentation";

export const inboxEnvironment = createInboxEnvironmentAtoms(connectionAtomRuntime);

const inboxBots = createBotEnvironmentAtoms(connectionAtomRuntime);

const sentDecisionsAtom = Atom.make<ReadonlyArray<SentInboxDecision>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile-inbox-sent-decisions"),
);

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
export function useInboxItemForThread(environmentId: EnvironmentId, threadId: ThreadId) {
  return findInboxItemForThread(useAtomValue(inboxAtom), environmentId, threadId);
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
    useAtomValue(inboxBots.list({ environmentId, input: {} })),
    () => [],
  );
  return (botId) => (botId === null ? null : (bots.find((bot) => bot.id === botId)?.name ?? null));
}

/** What the owner typed for an item whose send failed, and why, until it is sent again. */
interface FailedSend {
  readonly draft: InboxDraft | undefined;
  readonly error: string | null;
}
const failedSends = new Map<string, FailedSend>();
const failureKey = (environmentId: EnvironmentId, id: string) => `${environmentId}/${id}`;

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

/**
 * Answering an item sends it to "Done" at once, before the server replies. `begin` keeps what
 * was typed; `rollback` brings the item back and keeps the draft and the error for `failed`.
 * A decision the server published wins over the provisional one.
 */
export function inboxDecision(environmentId: EnvironmentId, item: InboxItem) {
  const key = failureKey(environmentId, item.id);
  const drop = () => {
    const sent = appAtomRegistry.get(sentDecisionsAtom);
    const decision = sent.find((d) => d.environmentId === environmentId && d.id === item.id);
    appAtomRegistry.set(
      sentDecisionsAtom,
      sent.filter((d) => d !== decision),
    );
    return decision;
  };
  return {
    begin: (outcome: SentInboxDecision["outcome"], draft?: InboxDraft) => {
      pruneSentDecisionsWhenPublished();
      failedSends.delete(key);
      appAtomRegistry.set(sentDecisionsAtom, [
        ...appAtomRegistry.get(sentDecisionsAtom),
        { environmentId, id: item.id, outcome, doneAt: new Date().toISOString(), draft },
      ]);
    },
    rollback: (error: string | null) => {
      failedSends.set(key, { draft: drop()?.draft, error });
    },
    /** The draft and error of the last failed send, until the next attempt. */
    failed: (): FailedSend | undefined => failedSends.get(key),
  };
}
