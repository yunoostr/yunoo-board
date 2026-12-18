import { useAtomValue } from "@effect/atom-react";
import { createInboxEnvironmentAtoms } from "@yunoo/client-runtime/state/inbox";
import { type EnvironmentId, type InboxItem, inboxBadgeCount } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { type EnvironmentInboxItem, mergeEnvironmentInbox } from "../components/inbox/inbox.logic";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";
import { environmentQueryDataAtom } from "./query";

export const inboxEnvironment = createInboxEnvironmentAtoms(connectionAtomRuntime);

interface EnvironmentInbox extends ReturnType<typeof mergeEnvironmentInbox> {
  /** False until each connected environment has answered, with its list or an error. */
  readonly loaded: boolean;
  /** Topics moving on without the owner, summed over the connected environments. */
  readonly othersCount: number;
  /** Requests still waiting that their ticket does not show: never listed nor counted. */
  readonly hidden: ReadonlyArray<EnvironmentInboxItem>;
}

const sameEntries = (
  a: ReadonlyArray<EnvironmentInboxItem>,
  b: ReadonlyArray<EnvironmentInboxItem>,
) =>
  a.length === b.length &&
  a.every((entry, index) => {
    const other = b[index];
    return entry.environmentId === other?.environmentId && entry.item === other.item;
  });

const sameEnvironmentInbox = (a: EnvironmentInbox, b: EnvironmentInbox) =>
  a.loaded === b.loaded &&
  a.othersCount === b.othersCount &&
  a.multipleEnvironments === b.multipleEnvironments &&
  sameEntries(a.items, b.items) &&
  sameEntries(a.updates, b.updates) &&
  sameEntries(a.done, b.done) &&
  sameEntries(a.hidden, b.hidden);

const environmentInboxAtom = Atom.make((get): EnvironmentInbox => {
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const lists: Array<{
    readonly environmentId: EnvironmentId;
    readonly items: ReadonlyArray<InboxItem>;
  }> = [];
  const hidden: Array<EnvironmentInboxItem> = [];
  let answered = 0;
  let othersCount = 0;
  for (const environmentId of connected) {
    const list = inboxEnvironment.list({ environmentId, input: {} });
    const state = get(environmentQueryDataAtom(list));
    if (state !== null || get(list)._tag !== "Initial") answered += 1;
    if (state === null) continue;
    othersCount += state.othersCount;
    lists.push({ environmentId, items: state.items });
    hidden.push(...state.hidden.map((item) => ({ environmentId, item })));
  }
  return {
    ...mergeEnvironmentInbox(lists),
    othersCount,
    loaded: connected.length > 0 && answered === connected.length,
    hidden,
  };
}).pipe(
  // The lists keep their identity until an item changes, so a refetch brings no new render.
  Atom.withEquality<EnvironmentInbox>(sameEnvironmentInbox),
  Atom.withLabel("web-environment-inbox"),
);

const inboxBadgeCountAtom = Atom.map(environmentInboxAtom, ({ items }) =>
  inboxBadgeCount(items.map((entry) => entry.item)),
);

/** The inbox of every connected environment: decisions waiting, updates, and decisions taken. */
export function useEnvironmentInbox(): EnvironmentInbox {
  return useAtomValue(environmentInboxAtom);
}

/** The decisions waiting on every connected environment. */
export function useInboxBadgeCount(): number {
  return useAtomValue(inboxBadgeCountAtom);
}
