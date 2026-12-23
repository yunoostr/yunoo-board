import {
  type EnvironmentInboxItem,
  type InboxItemRef,
  isInboxItemRef,
} from "@yunoo/client-runtime/state/inbox";
import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import type { EnvironmentId, InboxIssuePlanItem, InboxItem, YunooIssueId } from "@yunoo/contracts";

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

/** A row of the page: a thread's decision or update, or an automation's request. */
export type InboxPageEntry =
  | (EnvironmentInboxItem & { readonly source: "thread" })
  | (EnvironmentAutomationItem & { readonly source: "automation" });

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
 * One list of the threads' items and the automations' requests, newest first by `at`. Items that
 * tie keep the threads' first.
 */
export function inboxPage(
  threads: ReadonlyArray<EnvironmentInboxItem>,
  automations: ReadonlyArray<EnvironmentAutomationItem>,
  at: "createdAt" | "doneAt",
): ReadonlyArray<InboxPageEntry> {
  return [
    ...threads.map((entry) => ({ ...entry, source: "thread" as const })),
    ...automations.map((entry) => ({ ...entry, source: "automation" as const })),
  ].toSorted((left, right) => (right.item[at] ?? "").localeCompare(left.item[at] ?? ""));
}

/** The item on screen: the one picked while it is still listed, else the first of the page. */
export function selectedInboxItem<E extends Listed>(
  ordered: ReadonlyArray<E>,
  selected: PageRef | null,
): E | null {
  return ordered.find((entry) => isPageEntry(entry, selected)) ?? ordered[0] ?? null;
}

/** The item `step` places after `current` in the order of the page, stopping at either end. */
export function adjacentInboxItem<E extends Listed>(
  ordered: ReadonlyArray<E>,
  current: PageRef | null,
  step: 1 | -1,
): E | null {
  const index = ordered.findIndex((entry) => isPageEntry(entry, current));
  return ordered[Math.min(Math.max(index + step, 0), ordered.length - 1)] ?? null;
}
