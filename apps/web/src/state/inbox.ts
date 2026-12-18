import { useAtomValue } from "@effect/atom-react";
import { createInboxEnvironmentAtoms } from "@yunoo/client-runtime/state/inbox";
import { type EnvironmentId, type InboxItem, inboxBadgeCount } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import {
  type EnvironmentInboxItem,
  type SentInboxDecision,
  mergeEnvironmentInbox,
  withSentDecisions,
} from "../components/inbox/inbox.logic";
import { toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSummaries } from "./presentation";
import { environmentQueryDataAtom } from "./query";

export const inboxEnvironment = createInboxEnvironmentAtoms(connectionAtomRuntime);

const sentDecisionsAtom = Atom.make<ReadonlyArray<SentInboxDecision>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-inbox-sent-decisions"),
);

interface EnvironmentInbox extends ReturnType<typeof mergeEnvironmentInbox> {
  /** False until each connected environment has answered, with its list or an error. */
  readonly loaded: boolean;
  /** Topics moving on without the owner, summed over the connected environments. */
  readonly othersCount: number;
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
  sameEntries(a.done, b.done);

const environmentInboxAtom = Atom.make((get): EnvironmentInbox => {
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const sent = get(sentDecisionsAtom);
  const lists: Array<{
    readonly environmentId: EnvironmentId;
    readonly items: ReadonlyArray<InboxItem>;
  }> = [];
  let answered = 0;
  let othersCount = 0;
  for (const environmentId of connected) {
    const list = inboxEnvironment.list({ environmentId, input: {} });
    const state = get(environmentQueryDataAtom(list));
    const items = state?.items ?? null;
    othersCount += state?.othersCount ?? 0;
    if (items !== null || get(list)._tag !== "Initial") answered += 1;
    if (items !== null) {
      lists.push({ environmentId, items: withSentDecisions(environmentId, items, sent) });
    }
  }
  return {
    ...mergeEnvironmentInbox(lists),
    othersCount,
    loaded: connected.length > 0 && answered === connected.length,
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

/**
 * Answering an item sends it to "Done" at once, before the server replies. `rollback` brings it
 * back with an error toast. A decision the server published wins over the provisional one.
 */
export function inboxDecision(environmentId: EnvironmentId, item: InboxItem) {
  const drop = () =>
    appAtomRegistry.set(
      sentDecisionsAtom,
      appAtomRegistry
        .get(sentDecisionsAtom)
        .filter((d) => !(d.environmentId === environmentId && d.id === item.id)),
    );
  return {
    begin: (outcome: SentInboxDecision["outcome"]) =>
      appAtomRegistry.set(sentDecisionsAtom, [
        ...appAtomRegistry.get(sentDecisionsAtom),
        { environmentId, id: item.id, outcome, doneAt: new Date().toISOString() },
      ]),
    rollback: (title: string, description: string | null) => {
      drop();
      toastManager.add({ type: "error", title, description: description ?? undefined });
    },
  };
}
