import {
  type EnvironmentInboxItem,
  type InboxItemRef,
  isInboxItemRef,
} from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentAppTrouble } from "@yunoo/client-runtime/state/appTroubles";
import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import type { EnvironmentId, InboxIssuePlanItem, InboxItem, YunooIssueId } from "@yunoo/contracts";

import type { EnvironmentWorkflowQuestion } from "@yunoo/client-runtime/state/codeWorkflows";

export type InboxKind = InboxItem["kind"];

interface WaitingInbox {
  readonly items: ReadonlyArray<EnvironmentInboxItem>;
  /** Requests their ticket does not show, a more urgent one standing for them. */
  readonly hidden: ReadonlyArray<EnvironmentInboxItem>;
}

/** Still waiting on the owner: listed, or hidden behind a more urgent request of its ticket. */
export const isInboxItemWaiting = (inbox: WaitingInbox, ref: InboxItemRef) =>
  inbox.items.some((entry) => isInboxItemRef(entry, ref)) ||
  inbox.hidden.some((entry) => isInboxItemRef(entry, ref));

/** The plan waiting on an issue, even when a more urgent request of its ticket hides it. */
export const waitingIssuePlan = (
  inbox: WaitingInbox,
  environmentId: EnvironmentId,
  issueId: YunooIssueId,
) =>
  [...inbox.items, ...inbox.hidden].find(
    (entry): entry is EnvironmentInboxItem & { readonly item: InboxIssuePlanItem } =>
      entry.environmentId === environmentId &&
      entry.item.kind === "issue-plan" &&
      entry.item.issueId === issueId,
  )?.item;

/** One string for an id of an environment, for keys that hold strings. */
export const environmentKey = (environmentId: EnvironmentId, id: string) =>
  `${environmentId}/${id}`;

/** Every kind of item, in the order the docs list them. */
export const INBOX_KIND_ORDER = [
  "issue-plan",
  "between-bots",
  "pr-ready",
  "question",
  "approval",
  "task-done",
  "preview-ready",
] as const satisfies ReadonlyArray<InboxKind>;

/**
 * A row of the page: a thread's decision or update, an automation's request, a workflow's question,
 * or what stops the bots' apps.
 */
export type InboxPageEntry =
  | (EnvironmentInboxItem & { readonly source: "thread" })
  | (EnvironmentAutomationItem & { readonly source: "automation" })
  | (EnvironmentWorkflowQuestion & { readonly source: "workflow" })
  | (EnvironmentAppTrouble & { readonly source: "app" });

/** What a row of the page is told apart by: ids are unique within one environment. */
export interface PageRef {
  readonly environmentId: EnvironmentId;
  readonly id: string;
}
type Listed = { readonly environmentId: EnvironmentId; readonly item: { readonly id: string } };

/** Whether `entry` is the one `ref` points at, whatever its source. */
export const isPageEntry = (entry: Listed, ref: PageRef | null) =>
  ref !== null && entry.environmentId === ref.environmentId && entry.item.id === ref.id;

export const pageEntryRef = (entry: Listed): PageRef => ({
  environmentId: entry.environmentId,
  id: entry.item.id,
});

/**
 * One list of the threads' items, the automations' requests, the workflows' questions and what stops
 * the apps, newest first by `at`. Items that tie keep that order.
 */
export function inboxPage(
  threads: ReadonlyArray<EnvironmentInboxItem>,
  automations: ReadonlyArray<EnvironmentAutomationItem>,
  workflows: ReadonlyArray<EnvironmentWorkflowQuestion>,
  apps: ReadonlyArray<EnvironmentAppTrouble>,
  at: "createdAt" | "doneAt",
): ReadonlyArray<InboxPageEntry> {
  return [
    ...threads.map((entry) => ({ ...entry, source: "thread" as const })),
    ...automations.map((entry) => ({ ...entry, source: "automation" as const })),
    ...workflows.map((entry) => ({ ...entry, source: "workflow" as const })),
    ...apps.map((entry) => ({ ...entry, source: "app" as const })),
  ].toSorted((left, right) => (right.item[at] ?? "").localeCompare(left.item[at] ?? ""));
}

/** The item on screen: the one picked while it is still listed, else the first of the page. */
export function selectedInboxItem<E extends Listed>(
  ordered: ReadonlyArray<E>,
  selected: PageRef | null,
): E | null {
  return ordered.find((entry) => isPageEntry(entry, selected)) ?? ordered[0] ?? null;
}

type Dated = Listed & {
  readonly item: { readonly createdAt: string; readonly doneAt: string | null };
};

/** Where `entry` is in the page or, once it left, where it would be: the place the next one took. */
export function placeInPage(
  ordered: ReadonlyArray<Dated>,
  entry: Dated,
  at: "createdAt" | "doneAt",
): { readonly index: number; readonly listed: boolean } {
  const index = ordered.findIndex((other) => isPageEntry(other, pageEntryRef(entry)));
  if (index >= 0) return { index, listed: true };
  const date = entry.item[at] ?? "";
  const older = ordered.findIndex((other) => (other.item[at] ?? "") < date);
  return { index: older < 0 ? ordered.length : older, listed: false };
}

/**
 * The item `step` places after `current` in the order of the page, stopping at either end. One
 * that left the page counts from where it was.
 */
export function adjacentInboxItem<E extends Dated>(
  ordered: ReadonlyArray<E>,
  current: Dated | null,
  step: 1 | -1,
  at: "createdAt" | "doneAt",
): E | null {
  if (current === null) return ordered[0] ?? null;
  const { index, listed } = placeInPage(ordered, current, at);
  const next = listed ? index + step : step === 1 ? index : index - 1;
  return ordered[Math.min(Math.max(next, 0), ordered.length - 1)] ?? null;
}
