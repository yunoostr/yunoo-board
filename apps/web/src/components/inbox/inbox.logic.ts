import {
  type EnvironmentInboxItem,
  type InboxItemRef,
  isInboxItemRef,
} from "@yunoo/client-runtime/state/inbox";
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

/** The item on screen: the one picked while it is still listed, else the first of the page. */
export function selectedInboxItem(
  ordered: ReadonlyArray<EnvironmentInboxItem>,
  selected: InboxItemRef | null,
): EnvironmentInboxItem | null {
  return ordered.find((entry) => isInboxItemRef(entry, selected)) ?? ordered[0] ?? null;
}

/** The item `step` places after `current` in the order of the page, stopping at either end. */
export function adjacentInboxItem(
  ordered: ReadonlyArray<EnvironmentInboxItem>,
  current: InboxItemRef | null,
  step: 1 | -1,
): EnvironmentInboxItem | null {
  const index = ordered.findIndex((entry) => isInboxItemRef(entry, current));
  return ordered[Math.min(Math.max(index + step, 0), ordered.length - 1)] ?? null;
}

const RECOMMENDED_MARK = /\s*\(recommended\)/i;

export const isRecommendedOption = (label: string) => RECOMMENDED_MARK.test(label);

/** The label without the "(Recommended)" mark the agent appends. */
export const optionTitle = (label: string) => label.replace(RECOMMENDED_MARK, "").trim();
