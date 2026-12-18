import { doneInboxItems, inboxUpdates, pendingInboxItems } from "@yunoo/client-runtime/state/inbox";
import type { PendingUserInputDraftAnswer } from "@yunoo/client-runtime/state/pending-user-input";
import type { EnvironmentId, InboxIssuePlanItem, InboxItem, YunooIssueId } from "@yunoo/contracts";

export type InboxKind = InboxItem["kind"];

/** An item with the environment it lives on: item ids are only unique within one environment. */
export interface EnvironmentInboxItem {
  readonly environmentId: EnvironmentId;
  readonly item: InboxItem;
}

const newestFirst = (left: EnvironmentInboxItem, right: EnvironmentInboxItem) =>
  right.item.createdAt.localeCompare(left.item.createdAt);
const latestDoneFirst = (left: EnvironmentInboxItem, right: EnvironmentInboxItem) =>
  (right.item.doneAt ?? "").localeCompare(left.item.doneAt ?? "");

/**
 * The lists of every environment as one page: decisions waiting and updates newest first, decisions
 * taken the latest first, as inside one environment. Items that tie keep the order of the
 * environments, then their own.
 */
export function mergeEnvironmentInbox(
  lists: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly items: ReadonlyArray<InboxItem>;
  }>,
) {
  const tag = (pick: (items: ReadonlyArray<InboxItem>) => ReadonlyArray<InboxItem>) =>
    lists.flatMap(({ environmentId, items }) =>
      pick(items).map((item): EnvironmentInboxItem => ({ environmentId, item })),
    );
  return {
    /** Decisions waiting. */
    items: tag(pendingInboxItems).sort(newestFirst),
    updates: tag(inboxUpdates).sort(newestFirst),
    done: tag(doneInboxItems).sort(latestDoneFirst),
    /** True when the items of the three lists come from more than one environment. */
    multipleEnvironments: lists.filter(({ items }) => items.length > 0).length > 1,
  };
}

/** The pair that tells an item from every other, across environments. */
export interface InboxItemRef {
  readonly environmentId: EnvironmentId;
  readonly id: InboxItem["id"];
}

export const inboxItemRef = (entry: EnvironmentInboxItem): InboxItemRef => ({
  environmentId: entry.environmentId,
  id: entry.item.id,
});

export const isInboxItemRef = (entry: EnvironmentInboxItem, ref: InboxItemRef | null) =>
  ref !== null && entry.environmentId === ref.environmentId && entry.item.id === ref.id;

/** What the owner typed for an item: kept while the send is in flight, restored if it fails. */
export interface InboxDraft {
  /** Answers to a bot's questions, by question id. */
  readonly edits?: Record<string, PendingUserInputDraftAnswer>;
  /** A free answer or a note. */
  readonly text?: string;
}

/** A decision sent and not yet published by the server: the item reads as done meanwhile. */
export interface SentInboxDecision extends InboxItemRef {
  readonly draft?: InboxDraft | undefined;
  readonly outcome: NonNullable<InboxItem["outcome"]>;
  readonly doneAt: string;
}

/** Items just answered, as done; the server's own decision (same id, already done) wins. */
export const withSentDecisions = (
  environmentId: EnvironmentId,
  items: ReadonlyArray<InboxItem>,
  sent: ReadonlyArray<SentInboxDecision>,
): ReadonlyArray<InboxItem> =>
  sent.length === 0
    ? items
    : items.map((item) => {
        const decision = sent.find((d) => d.environmentId === environmentId && d.id === item.id);
        return decision === undefined || item.doneAt !== null
          ? item
          : { ...item, doneAt: decision.doneAt, outcome: decision.outcome };
      });

/**
 * The sent decisions the server has not published yet: the others are dropped, because their
 * item is done in the server's list or gone from it. An environment with no list stays.
 */
export const unpublishedDecisions = (
  lists: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly items: ReadonlyArray<InboxItem>;
  }>,
  sent: ReadonlyArray<SentInboxDecision>,
): ReadonlyArray<SentInboxDecision> =>
  sent.filter((decision) => {
    const list = lists.find((entry) => entry.environmentId === decision.environmentId);
    return (
      list === undefined ||
      list.items.some((item) => item.id === decision.id && item.doneAt === null)
    );
  });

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
