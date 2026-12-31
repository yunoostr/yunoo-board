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
import { automationInboxCountAtom } from "./automation-inbox";
import { botEnvironment } from "./bots";
import { workflowQuestionCountAtom } from "./code-workflows";
import { inboxDecision as decisionStore, sentDecisionsAtom } from "./inbox-decision";
import { environmentIdsAtom, environmentPresentations } from "./presentation";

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

/** The environments that are turned on: a disabled one never subscribes, so it never answers. */
const enabledEnvironmentIdsAtom = Atom.make((get) =>
  get(environmentIdsAtom).filter(
    (environmentId) =>
      get(environmentPresentations.presentationAtom(environmentId))?.entry.enabled === true,
  ),
).pipe(
  Atom.withEquality<ReadonlyArray<EnvironmentId>>(
    (a, b) => a.length === b.length && a.every((id, index) => id === b[index]),
  ),
  Atom.withLabel("mobile-inbox-environment-ids"),
);

const connectionPhaseAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.presentationAtom(environmentId))?.connection.phase ?? null,
  ).pipe(Atom.withLabel(`mobile-inbox-connection-phase:${environmentId}`)),
);

export const inboxAtom = createMergedInboxAtom({
  environmentIdsAtom: enabledEnvironmentIdsAtom,
  listAtom: listWithSentDecisionsAtom,
  connectionPhaseAtom,
});

const serverListsAtom = Atom.make((get) =>
  get(enabledEnvironmentIdsAtom).flatMap((environmentId) => {
    const state = AsyncResult.getOrElse(get(serverListAtom(environmentId)), () => null);
    return state === null ? [] : [{ environmentId, items: state.items }];
  }),
).pipe(Atom.withLabel("mobile-inbox-server-lists"));

/** Decisions waiting, updates and decisions taken, over every environment. */
export function useInbox() {
  const {
    items,
    updates,
    done,
    othersCount,
    badgeCount,
    offlineEnvironmentIds,
    unansweredEnvironmentIds,
    loaded,
  } = useAtomValue(inboxAtom);
  return {
    pending: items,
    updates,
    done,
    othersCount,
    badgeCount,
    offlineEnvironmentIds,
    unansweredEnvironmentIds,
    loaded,
  };
}

/** What waits for the owner over every environment, automations and workflows included. */
export function useInboxBadgeCount() {
  return (
    useAtomValue(inboxAtom, ({ badgeCount }) => badgeCount) +
    useAtomValue(automationInboxCountAtom, ({ count }) => count) +
    useAtomValue(workflowQuestionCountAtom, ({ count }) => count)
  );
}

/** The badge count for the app icon: null until every environment has answered or been found away. */
export function useInboxIconBadge() {
  const count = useInboxBadgeCount();
  const isLoaded = useAtomValue(inboxAtom, ({ loaded }) => loaded);
  const automationsLoaded = useAtomValue(automationInboxCountAtom, ({ loaded }) => loaded);
  const workflowsLoaded = useAtomValue(workflowQuestionCountAtom, ({ loaded }) => loaded);
  return isLoaded && automationsLoaded && workflowsLoaded ? count : null;
}

/** True once the environment sent its list. */
export function useInboxEnvironmentLoaded(environmentId: EnvironmentId) {
  return AsyncResult.isSuccess(useAtomValue(serverListAtom(environmentId)));
}

export function useInboxItem(environmentId: EnvironmentId | null, itemId: InboxItem["id"] | null) {
  return useAtomValue(inboxAtom, (inbox) =>
    environmentId === null || itemId === null ? null : findInboxItem(inbox, environmentId, itemId),
  );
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
