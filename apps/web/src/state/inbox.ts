import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentInboxItem,
  type InboxDraft,
  type SentInboxDecision,
  createInboxEnvironmentAtoms,
  mergeEnvironmentInbox,
  unpublishedDecisions,
  withSentDecisions,
} from "@yunoo/client-runtime/state/inbox";
import {
  type EnvironmentAutomationItem,
  createAutomationInboxEnvironmentAtoms,
  isAutomationItemWaiting,
} from "@yunoo/client-runtime/state/automationInbox";
import { type EnvironmentId, type InboxItem, inboxBadgeCount } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { appTroublesAtom } from "./appTroubles";
import { workflowQuestionsAtom } from "./codeWorkflows";
import { environmentPresentations, environmentSummaries } from "./presentation";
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

/** What the servers hold, as they published it. */
const serverInboxAtom = Atom.make((get) => {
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
    lists,
    hidden,
    othersCount,
    loaded: connected.length > 0 && answered === connected.length,
  };
});

const environmentInboxAtom = Atom.make((get): EnvironmentInbox => {
  const { lists, othersCount, loaded, hidden } = get(serverInboxAtom);
  const sent = get(sentDecisionsAtom);
  return {
    ...mergeEnvironmentInbox(
      lists.map(({ environmentId, items }) => ({
        environmentId,
        items: withSentDecisions(environmentId, items, sent),
      })),
    ),
    othersCount,
    loaded,
    hidden,
  };
}).pipe(
  // The lists keep their identity until an item changes, so a refetch brings no new render.
  Atom.withEquality<EnvironmentInbox>(sameEnvironmentInbox),
  Atom.withLabel("web-environment-inbox"),
);

export const automationInbox = createAutomationInboxEnvironmentAtoms(connectionAtomRuntime);

/** What automations tell the owner or wait on them for, on every connected server running them. */
export const automationEntriesAtom = Atom.make((get) => {
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const configs = get(environmentPresentations.serverConfigsAtom);
  const entries: Array<EnvironmentAutomationItem> = [];
  let loaded = true;
  for (const environmentId of connected) {
    if (configs.get(environmentId)?.settings.automationsEnabled !== true) continue;
    const list = automationInbox.list({ environmentId, input: {} });
    const state = get(environmentQueryDataAtom(list));
    if (state === null && get(list)._tag === "Initial") loaded = false;
    entries.push(...(state?.items ?? []).map((item) => ({ environmentId, item })));
  }
  return { entries, loaded };
}).pipe(Atom.withLabel("web-automation-inbox"));

/** Automation requests, newest first, as the owner still has them or is done with them. */
export function useAutomationInbox() {
  const { entries, loaded } = useAtomValue(automationEntriesAtom);
  const newest = (left: EnvironmentAutomationItem, right: EnvironmentAutomationItem) =>
    right.item.createdAt.localeCompare(left.item.createdAt);
  return {
    waiting: entries.filter((entry) => isAutomationItemWaiting(entry.item)).toSorted(newest),
    done: entries.filter((entry) => !isAutomationItemWaiting(entry.item)).toSorted(newest),
    /** False while a server running automations has not sent its list. */
    loaded,
  };
}

/** What "For you" lists, which the icon counts too: one count for both. */
const inboxBadgeCountAtom = Atom.make(
  (get) =>
    inboxBadgeCount(get(environmentInboxAtom).items.map((entry) => entry.item)) +
    get(automationEntriesAtom).entries.filter((entry) => isAutomationItemWaiting(entry.item))
      .length +
    get(workflowQuestionsAtom).entries.length +
    get(appTroublesAtom).entries.length,
);

/** The inbox of every connected environment: decisions waiting, updates, and decisions taken. */
export function useEnvironmentInbox(): EnvironmentInbox {
  return useAtomValue(environmentInboxAtom);
}

/** The decisions waiting on every connected environment. */
export function useInboxBadgeCount(): number {
  return useAtomValue(inboxBadgeCountAtom);
}

const inboxLoadedAtom = Atom.map(environmentInboxAtom, ({ loaded }) => loaded);

/** Whether every connected environment has sent its list. */
export function useInboxLoaded(): boolean {
  return useAtomValue(inboxLoadedAtom);
}

/** What the owner typed for an item whose send failed, until it is opened again. */
const restoredDrafts = new Map<string, InboxDraft>();
const draftKey = (environmentId: EnvironmentId, id: string) => `${environmentId}/${id}`;

let pruning = false;
/** Once the server publishes a decision it replaces the provisional one: forget the latter. */
function pruneSentDecisionsWhenPublished() {
  if (pruning) return;
  pruning = true;
  appAtomRegistry.subscribe(serverInboxAtom, ({ lists }) => {
    const sent = appAtomRegistry.get(sentDecisionsAtom);
    const kept = unpublishedDecisions(lists, sent);
    if (kept.length !== sent.length) appAtomRegistry.set(sentDecisionsAtom, kept);
  });
}

/**
 * Answering an item sends it to "Done" at once, before the server replies. `begin` keeps what
 * was typed; `rollback` brings the item back with an error toast and keeps the draft for
 * `restored`. A decision the server published wins over the provisional one.
 */
export function inboxDecision(environmentId: EnvironmentId, item: InboxItem) {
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
      restoredDrafts.delete(draftKey(environmentId, item.id));
      appAtomRegistry.set(sentDecisionsAtom, [
        ...appAtomRegistry.get(sentDecisionsAtom),
        { environmentId, id: item.id, outcome, doneAt: new Date().toISOString(), draft },
      ]);
    },
    rollback: (title: string, description: string | null) => {
      const draft = drop()?.draft;
      if (draft !== undefined) restoredDrafts.set(draftKey(environmentId, item.id), draft);
      toastManager.add({ type: "error", title, description: description ?? undefined });
    },
    /** The draft of the last failed send, until the next attempt. */
    restored: (): InboxDraft | undefined => restoredDrafts.get(draftKey(environmentId, item.id)),
  };
}
