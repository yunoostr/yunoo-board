import {
  type InboxItem,
  type InboxTicket,
  isInboxUpdate,
  type OrchestrationV2AppThread,
  threadIssueKeyOf,
} from "@yunoo/contracts";

import {
  threadPullRequestKeyOf,
  visibleThreadPullRequests,
} from "../sourceControl/threadPullRequests.ts";

/** The thread's oldest linked issue: its ticket when it has one. */
export const ticketIssue = (thread: Pick<OrchestrationV2AppThread, "issues">) =>
  (thread.issues ?? []).toSorted((a, b) => a.linkedAt.localeCompare(b.linkedAt))[0];

/** The thread's oldest linked issue, else its first open pull request, else the thread itself. */
export function threadTicket(
  thread: Pick<OrchestrationV2AppThread, "id" | "title" | "issues" | "pullRequests">,
): InboxTicket {
  const issue = ticketIssue(thread);
  if (issue !== undefined) {
    return {
      source: "issue",
      key: threadIssueKeyOf(issue),
      label: issue.displayKey,
      title: issue.title,
      url: issue.url,
    };
  }
  const pullRequest = visibleThreadPullRequests(thread.pullRequests ?? []).find(
    (link) => link.snapshot?.state === "open",
  );
  if (pullRequest?.snapshot != null) {
    return {
      source: "pull-request",
      key: threadPullRequestKeyOf(pullRequest),
      label: `#${pullRequest.number}`,
      title: pullRequest.snapshot.title,
      url: pullRequest.url,
    };
  }
  return { source: "thread", key: thread.id, label: null, title: thread.title, url: null };
}

/**
 * An item's ticket from its thread's, when known. A plan belongs to its issue: without an issue
 * linked to the thread, the plan's identifier is the key.
 */
export function itemTicket(item: InboxItem, thread: InboxTicket | undefined): InboxTicket {
  if (item.kind === "issue-plan" && thread?.source !== "issue") {
    return {
      source: "issue",
      key: item.identifier,
      label: item.identifier,
      title: item.title,
      url: null,
    };
  }
  return (
    thread ?? { source: "thread", key: item.threadId, label: null, title: item.title, url: null }
  );
}

/** As `YB-12 · Inbox v2`. */
export const ticketTitle = (ticket: InboxTicket) =>
  ticket.label === null ? ticket.title : `${ticket.label} · ${ticket.title}`;

const URGENCY: ReadonlyArray<InboxItem["kind"]> = [
  "approval",
  "question",
  "between-bots",
  "issue-plan",
  "pr-ready",
];
const SOURCES: ReadonlyArray<InboxTicket["source"] | undefined> = [
  "issue",
  "pull-request",
  "thread",
];
const rank = <T>(order: ReadonlyArray<T>, value: T) => {
  const index = order.indexOf(value);
  return index === -1 ? order.length : index;
};

/** Before `other`: decided first, then the item whose ticket is an issue, then a pull request. */
const keeps = (item: InboxItem, other: InboxItem) =>
  item.outcome !== undefined || other.outcome !== undefined
    ? other.outcome === undefined
    : rank(SOURCES, item.ticket?.source) < rank(SOURCES, other.ticket?.source);

/** Before `other` in its ticket: the more urgent request, then the older one. */
const precedes = (item: InboxItem, other: InboxItem) => {
  const urgency = rank(URGENCY, item.kind) - rank(URGENCY, other.kind);
  return urgency === 0 ? item.createdAt < other.createdAt : urgency < 0;
};

/** One item per id: a pull request linked to two threads is listed by both. */
function oneItemPerId(items: ReadonlyArray<InboxItem>) {
  const byId = new Map<string, InboxItem>();
  for (const item of items) {
    const other = byId.get(item.id);
    if (other === undefined || keeps(item, other)) byId.set(item.id, item);
  }
  return byId.values();
}

/**
 * What the inbox shows, latest first: one item per id (a pull request linked to two threads is
 * listed by both), and of the open requests of a ticket only the most urgent. Updates and
 * decided items are all shown.
 */
export function publishedItems(items: ReadonlyArray<InboxItem>): ReadonlyArray<InboxItem> {
  const shown: Array<InboxItem> = [];
  const firstOfTicket = new Map<string, InboxItem>();
  for (const item of oneItemPerId(items)) {
    const key = item.ticket?.key;
    if (item.doneAt !== null || isInboxUpdate(item) || key === undefined) {
      shown.push(item);
      continue;
    }
    const other = firstOfTicket.get(key);
    if (other === undefined || precedes(item, other)) firstOfTicket.set(key, item);
  }
  return [...shown, ...firstOfTicket.values()].toSorted((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

/**
 * The open requests `publishedItems` leaves out, because a more urgent one shows their ticket:
 * still waiting, never listed nor counted. One item per id, latest first.
 */
export function hiddenItems(
  items: ReadonlyArray<InboxItem>,
  published: ReadonlyArray<InboxItem>,
): ReadonlyArray<InboxItem> {
  const shown = new Set(published.map((item) => item.id));
  return [...oneItemPerId(items)]
    .filter((item) => !shown.has(item.id))
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
}
