import type {
  Bot,
  ProjectId,
  YunooIssue,
  YunooIssueActor,
  YunooIssueAssigneeFilter,
  YunooIssueFilters,
  YunooIssueActivity,
  YunooIssueComment,
  YunooIssuePriority,
  YunooIssueStatus,
} from "@yunoo/contracts";

/** The Assignee choices: the project's bots first, then the others, which join it when picked. */
export function assigneeBots(bots: ReadonlyArray<Bot>, projectId: ProjectId | null) {
  return {
    inProject: bots.filter((bot) => projectId !== null && bot.projects.includes(projectId)),
    others: bots.filter((bot) => projectId === null || !bot.projects.includes(projectId)),
  };
}

export const NO_YUNOO_ISSUE_FILTERS: YunooIssueFilters = {
  status: [],
  priority: [],
  assignee: [],
  createdBy: [],
  labels: [],
  projectIds: [],
};

/** The views every server starts with: each one is only a set of filters. */
export const DEFAULT_YUNOO_ISSUE_VIEWS = [
  { key: "all", filters: NO_YUNOO_ISSUE_FILTERS },
  {
    key: "active",
    filters: { ...NO_YUNOO_ISSUE_FILTERS, status: ["todo", "in_progress", "in_review"] },
  },
  { key: "backlog", filters: { ...NO_YUNOO_ISSUE_FILTERS, status: ["backlog"] } },
  { key: "bots", filters: { ...NO_YUNOO_ISSUE_FILTERS, assignee: [{ type: "bots" }] } },
] as const satisfies ReadonlyArray<{
  readonly key: string;
  readonly filters: YunooIssueFilters;
}>;
export type DefaultYunooIssueViewKey = (typeof DEFAULT_YUNOO_ISSUE_VIEWS)[number]["key"];

const YUNOO_ISSUE_FACETS = [
  "status",
  "priority",
  "assignee",
  "createdBy",
  "labels",
  "projectIds",
] as const satisfies ReadonlyArray<keyof YunooIssueFilters>;
export type YunooIssueFacet = (typeof YUNOO_ISSUE_FACETS)[number];

export const actorKey = (actor: YunooIssueActor | YunooIssueAssigneeFilter): string =>
  actor.type === "bot" ? `bot:${actor.botId}` : actor.type;

/** An issue stays when it matches one value of every facet that lists any. */
export function issueMatchesFilters(issue: YunooIssue, filters: YunooIssueFilters): boolean {
  const { assignee } = issue;
  return (
    (filters.status.length === 0 || filters.status.includes(issue.status)) &&
    (filters.priority.length === 0 || filters.priority.includes(issue.priority)) &&
    (filters.assignee.length === 0 ||
      (assignee !== null &&
        filters.assignee.some(
          (wanted) =>
            (wanted.type === "bots" && assignee.type === "bot") ||
            actorKey(wanted) === actorKey(assignee),
        ))) &&
    (filters.createdBy.length === 0 ||
      filters.createdBy.some((wanted) => actorKey(wanted) === actorKey(issue.createdBy))) &&
    (filters.labels.length === 0 || issue.labels.some((label) => filters.labels.includes(label))) &&
    (filters.projectIds.length === 0 || filters.projectIds.includes(issue.projectId))
  );
}

/** Closing an issue stops the task of the bot assigned to it. */
export const stopsBotTask = (issue: YunooIssue, status: YunooIssueStatus): boolean =>
  issue.assignee?.type === "bot" &&
  (status === "done" || status === "canceled") &&
  issue.status !== "done" &&
  issue.status !== "canceled";

/** Two sets of filters are the same when each facet holds the same values, in any order. */
export function sameYunooIssueFilters(left: YunooIssueFilters, right: YunooIssueFilters): boolean {
  return YUNOO_ISSUE_FACETS.every((facet) => {
    const wanted: ReadonlyArray<string> = right[facet].map((value) =>
      typeof value === "string" ? value : actorKey(value),
    );
    const found = left[facet].map((value) => (typeof value === "string" ? value : actorKey(value)));
    return found.length === wanted.length && found.every((value) => wanted.includes(value));
  });
}

export const hasYunooIssueFilters = (filters: YunooIssueFilters): boolean =>
  YUNOO_ISSUE_FACETS.some((facet) => filters[facet].length > 0);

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

/** The link as given when it is an http or https URL; anything else, such as `javascript:`, is not a link. */
export function safePullRequestUrl(value: string | null): string | null {
  if (value === null) return null;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export type YunooIssueTimelineEntry =
  | { readonly kind: "comment"; readonly entry: YunooIssueComment }
  | { readonly kind: "activity"; readonly entry: YunooIssueActivity };

/** Comments and changes in one list, oldest first. */
export function issueTimeline(
  comments: ReadonlyArray<YunooIssueComment>,
  activity: ReadonlyArray<YunooIssueActivity>,
): ReadonlyArray<YunooIssueTimelineEntry> {
  return [
    ...comments.map((entry) => ({ kind: "comment" as const, entry })),
    ...activity.map((entry) => ({ kind: "activity" as const, entry })),
  ].toSorted((left, right) => left.entry.createdAt.localeCompare(right.entry.createdAt));
}
