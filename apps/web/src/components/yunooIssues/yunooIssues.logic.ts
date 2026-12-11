import type { YunooIssue, YunooIssuePriority, YunooIssueStatus } from "@yunoo/contracts";

export const YUNOO_ISSUE_VIEWS = ["all", "active", "backlog", "bots"] as const;
export type YunooIssueView = (typeof YUNOO_ISSUE_VIEWS)[number];

/** The workflow, from the idea to the end. */
export const YUNOO_ISSUE_STATUSES: ReadonlyArray<YunooIssueStatus> = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "done",
  "canceled",
];

/** Started work first, as Linear lists it; finished work last. */
const YUNOO_ISSUE_STATUS_ORDER: ReadonlyArray<YunooIssueStatus> = [
  "in_progress",
  "in_review",
  "todo",
  "backlog",
  "done",
  "canceled",
];

export const YUNOO_ISSUE_PRIORITY_ORDER: ReadonlyArray<YunooIssuePriority> = [
  "none",
  "urgent",
  "high",
  "medium",
  "low",
];

const PRIORITY_RANK: Record<YunooIssuePriority, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  none: 4,
};

const ACTIVE: ReadonlySet<YunooIssueStatus> = new Set(["todo", "in_progress", "in_review"]);

export function issueInView(issue: YunooIssue, view: YunooIssueView): boolean {
  switch (view) {
    case "all":
      return true;
    case "active":
      return ACTIVE.has(issue.status);
    case "backlog":
      return issue.status === "backlog";
    case "bots":
      return issue.assignee?.type === "bot";
  }
}

export interface YunooIssueGroup {
  readonly status: YunooIssueStatus;
  readonly issues: ReadonlyArray<YunooIssue>;
}

/** Groups in status order, empty ones left out; urgent issues first, then the latest touched. */
export function groupIssuesByStatus(
  issues: ReadonlyArray<YunooIssue>,
): ReadonlyArray<YunooIssueGroup> {
  return YUNOO_ISSUE_STATUS_ORDER.flatMap((status) => {
    const inStatus = issues
      .filter((issue) => issue.status === status)
      .toSorted(
        (left, right) =>
          PRIORITY_RANK[left.priority] - PRIORITY_RANK[right.priority] ||
          right.updatedAt.localeCompare(left.updatedAt),
      );
    return inStatus.length === 0 ? [] : [{ status, issues: inStatus }];
  });
}

/** Labels typed as `bug, ui` become `["bug", "ui"]`, without blanks or repeats. */
export function parseLabels(text: string): ReadonlyArray<string> {
  return [
    ...new Set(
      text
        .split(",")
        .map((label) => label.trim())
        .filter((label) => label !== ""),
    ),
  ];
}
