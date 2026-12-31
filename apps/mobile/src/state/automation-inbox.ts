import { useAtomValue } from "@effect/atom-react";
import {
  createAutomationInboxEnvironmentAtoms,
  type EnvironmentAutomationItem,
  isAutomationItemWaiting,
} from "@yunoo/client-runtime/state/automationInbox";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import type { AutomationInboxItem, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { answerTo, givenAnswersAtom, withAnswer } from "./automation-answer";
import { environmentIdsAtom, environmentPresentations } from "./presentation";

export const automationInbox = createAutomationInboxEnvironmentAtoms(connectionAtomRuntime);

interface Listed {
  readonly items: ReadonlyArray<AutomationInboxItem>;
  /** False while the machine may still send its list. */
  readonly loaded: boolean;
}
const NOTHING: Listed = { items: [], loaded: true };

/** What one machine's automations tell the owner. One that dropped keeps the last list it sent. */
const environmentItemsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): Listed => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    if (presentation === null || !presentation.entry.enabled) return NOTHING;
    const isAway =
      presentation.entry.serverUpdateRequired === true ||
      isEnvironmentAway(presentation.connection.phase);
    if (presentation.serverConfig === null) return { items: [], loaded: isAway };
    if (!presentation.serverConfig.settings.automationsEnabled) return NOTHING;
    const result = get(automationInbox.list({ environmentId, input: {} }));
    const list = AsyncResult.getOrElse(result, () => null);
    return {
      items: list?.items ?? [],
      loaded: list !== null || isAway || AsyncResult.isFailure(result),
    };
  }).pipe(
    Atom.withEquality<Listed>((a, b) => a.items === b.items && a.loaded === b.loaded),
    Atom.withLabel(`mobile-automation-inbox:${environmentId}`),
  ),
);

const byDate =
  (at: "createdAt" | "doneAt") => (left: EnvironmentAutomationItem, right: typeof left) =>
    (right.item[at] ?? "").localeCompare(left.item[at] ?? "");

export const automationInboxAtom = Atom.make((get) => {
  const answers = get(givenAnswersAtom);
  const machines = get(environmentIdsAtom).map((environmentId) => ({
    environmentId,
    ...get(environmentItemsAtom(environmentId)),
  }));
  // `filter` below makes the copies that are sorted.
  const entries = machines.flatMap(({ environmentId, items }) =>
    items.map((item) => withAnswer(answers, { environmentId, item })),
  );
  return {
    waiting: entries.filter(({ item }) => isAutomationItemWaiting(item)).sort(byDate("createdAt")),
    done: entries.filter(({ item }) => !isAutomationItemWaiting(item)).sort(byDate("doneAt")),
    loaded: machines.every(({ loaded }) => loaded),
  };
}).pipe(Atom.withLabel("mobile-automation-inbox"));

/** What automations tell the owner or wait on them for, over every machine: still to see, then seen. */
export const useAutomationInbox = () => useAtomValue(automationInboxAtom);

/** How many still wait, for the badges; `loaded` once no machine may still send its list. */
export const automationInboxCountAtom = Atom.map(automationInboxAtom, ({ waiting, loaded }) => ({
  count: waiting.length,
  loaded,
}));

/** One of them by its id; null when no list has it. */
export const useAutomationItem = (environmentId: EnvironmentId, id: string) =>
  useAtomValue(
    automationInboxAtom,
    ({ waiting, done }) =>
      [...waiting, ...done].find(
        (entry) => entry.environmentId === environmentId && entry.item.id === id,
      )?.item ?? null,
  );

/** What became of the answer given here to a request; null when there is none. */
export const useGivenAnswer = (entry: EnvironmentAutomationItem) =>
  useAtomValue(givenAnswersAtom, (answers) => answerTo(answers, entry));

type Approval = Extract<AutomationInboxItem, { readonly kind: "approval" }>;

/** The approvals an automation of `environmentId` waits on, the oldest first. */
export const useWaitingApprovals = (environmentId: EnvironmentId, automationId: string) =>
  useAutomationInbox()
    .waiting.flatMap(({ environmentId: at, item }): ReadonlyArray<Approval> =>
      at === environmentId && item.automationId === automationId && item.kind === "approval"
        ? [item]
        : [],
    )
    .reverse();
