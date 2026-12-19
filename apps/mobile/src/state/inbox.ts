import { useAtomValue } from "@effect/atom-react";
import {
  createInboxEnvironmentAtoms,
  createMergedInboxAtom,
  findInboxItem,
  findInboxItemForThread,
} from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentId, InboxItem, ThreadId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentIdsAtom } from "./presentation";

export const inboxEnvironment = createInboxEnvironmentAtoms(connectionAtomRuntime);

const inboxAtom = createMergedInboxAtom({
  environmentIdsAtom,
  listAtom: (environmentId) => inboxEnvironment.list({ environmentId, input: {} }),
});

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
