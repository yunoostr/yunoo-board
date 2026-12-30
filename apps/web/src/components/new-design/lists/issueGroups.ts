import type { IssueState, YunooIssueStatus } from "@yunoo/contracts";

/** What waits for the person first, then what is under way; finished work last. */
export const ISSUE_GROUP_ORDER: ReadonlyArray<YunooIssueStatus> = [
  "in_review",
  "in_progress",
  "todo",
  "backlog",
  "done",
  "canceled",
];

const OPEN_STATES: Readonly<Record<string, YunooIssueStatus>> = {
  "in progress": "in_progress",
  started: "in_progress",
  "in review": "in_review",
  backlog: "backlog",
  triage: "backlog",
};

/**
 * Where a tracker's issue goes among Yunoo's own. A tracker names its open states as it likes: a
 * name this list does not know stays with what is to do, and the row still says it.
 */
export function trackerIssueStatus(state: IssueState): YunooIssueStatus {
  if (state.category === "closed") {
    return state.closeReason === undefined || state.closeReason === "completed"
      ? "done"
      : "canceled";
  }
  const name = state.name
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]+/g, " ");
  return OPEN_STATES[name] ?? "todo";
}

/** The groups that hold something, each in the order the rows came in. */
export function groupByStatus<Item>(
  items: ReadonlyArray<Item>,
  statusOf: (item: Item) => YunooIssueStatus,
) {
  return ISSUE_GROUP_ORDER.flatMap((status) => {
    const rows = items.filter((item) => statusOf(item) === status);
    return rows.length === 0 ? [] : [{ status, rows }];
  });
}
