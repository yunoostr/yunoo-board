import type {
  Bot,
  EnvironmentId,
  ProjectId,
  YunooIssue,
  YunooIssueActivity,
  YunooIssueComment,
  YunooIssuePriority,
  YunooIssueStatus,
} from "@yunoo/contracts";

/** An issue with the environment that keeps it: issue ids are only unique within one environment. */
export type EnvironmentYunooIssue = YunooIssue & { readonly environmentId: EnvironmentId };

/** The Assignee choices: the project's bots first, then the others, which join it when picked. */
export function assigneeBots<B extends Pick<Bot, "projects">>(
  bots: ReadonlyArray<B>,
  projectId: ProjectId | null,
) {
  return {
    inProject: bots.filter((bot) => projectId !== null && bot.projects.includes(projectId)),
    others: bots.filter((bot) => projectId === null || !bot.projects.includes(projectId)),
  };
}

/** Closing an issue stops the task of the bot assigned to it. */
export const stopsBotTask = (issue: YunooIssue, status: YunooIssueStatus): boolean =>
  issue.assignee?.type === "bot" &&
  (status === "done" || status === "canceled") &&
  issue.status !== "done" &&
  issue.status !== "canceled";

export const YUNOO_ISSUE_STATUSES: ReadonlyArray<YunooIssueStatus> = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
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
  ].sort((left, right) => left.entry.createdAt.localeCompare(right.entry.createdAt));
}

/**
 * The Yunoo issues the tracker list's own controls leave in: Open, Closed or All, the people
 * filter and the search text, newest first. "Mentioning me" leaves none, as a Yunoo issue
 * mentions nobody. The page applies the label and project filters itself, and an assignee
 * filter leaves no Yunoo issue in, since a tracker assignee is a login and a Yunoo one is a bot.
 */
export function issuesForListFilters<Issue extends YunooIssue>(
  issues: ReadonlyArray<Issue>,
  filters: {
    readonly state: "all" | "open" | "closed";
    readonly involvement: "all" | "assigned" | "authored" | "mentioned";
    readonly query: string;
    readonly order: "created" | "updated";
  },
): ReadonlyArray<Issue> {
  const query = filters.query.trim().toLowerCase();
  return issues
    .filter((issue) => {
      const closed = issue.status === "done" || issue.status === "canceled";
      return (
        (filters.state === "all" || closed === (filters.state === "closed")) &&
        (filters.involvement === "all" ||
          (filters.involvement === "assigned" && issue.assignee?.type === "owner") ||
          (filters.involvement === "authored" && issue.createdBy.type === "owner")) &&
        (query === "" ||
          issue.title.toLowerCase().includes(query) ||
          issue.identifier.toLowerCase().includes(query))
      );
    })
    .sort((left, right) =>
      filters.order === "created"
        ? right.createdAt.localeCompare(left.createdAt)
        : right.updatedAt.localeCompare(left.updatedAt),
    );
}
