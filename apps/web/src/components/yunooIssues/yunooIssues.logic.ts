import type {
  Bot,
  EnvironmentId,
  ProjectId,
  YunooIssue,
  YunooIssueActor,
  YunooIssueAssigneeFilter,
  YunooIssueFilters,
  YunooIssueActivity,
  YunooIssueComment,
  YunooIssuePriority,
  YunooIssueStatus,
  YunooIssueView,
} from "@yunoo/contracts";

/** An issue with the environment that keeps it: issue ids are only unique within one environment. */
export type EnvironmentYunooIssue = YunooIssue & { readonly environmentId: EnvironmentId };

/** A saved view with its environment: it applies to the issues of that environment only. */
export interface EnvironmentYunooIssueView {
  readonly environmentId: EnvironmentId;
  readonly view: YunooIssueView;
}

/** The key of an issue (or view) across environments, for React keys and drag ids. */
export const environmentKey = (environmentId: EnvironmentId, id: string): string =>
  `${environmentId}:${id}`;

/** True when the issues come from more than one environment: only then do they name theirs. */
export function hasSeveralIssueEnvironments(
  issues: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
): boolean {
  return issues.some((issue) => issue.environmentId !== issues[0]?.environmentId);
}

/** The issue of `environmentId` that `issueId` names, by id or by identifier such as `YUN-3`. */
export function findEnvironmentIssue(
  issues: ReadonlyArray<EnvironmentYunooIssue>,
  environmentId: string,
  issueId: string,
): EnvironmentYunooIssue | undefined {
  return issues.find(
    (issue) =>
      issue.environmentId === environmentId &&
      (issue.id === issueId || issue.identifier === issueId),
  );
}

export type LegacyYunooIssueTarget =
  | { readonly kind: "waiting" }
  | { readonly kind: "none" }
  | { readonly kind: "issue"; readonly issue: EnvironmentYunooIssue };

/**
 * Where `/yunoo-issues/<issueId>`, the address from before environments, goes: the issue of that
 * id on the primary environment, else the only issue of that id. It aimed at the primary
 * environment, so it waits for that one to answer before picking another's; `gaveUp` ends the
 * wait for an environment that never answers.
 */
export function legacyYunooIssueTarget(input: {
  readonly issues: ReadonlyArray<EnvironmentYunooIssue>;
  readonly loaded: boolean;
  readonly answered: ReadonlyArray<EnvironmentId>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly issueId: string;
  readonly gaveUp: boolean;
}): LegacyYunooIssueTarget {
  const { primaryEnvironmentId, issueId } = input;
  const matches = input.issues.filter(
    (issue) => issue.id === issueId || issue.identifier === issueId,
  );
  const onPrimary = matches.find((issue) => issue.environmentId === primaryEnvironmentId);
  if (onPrimary !== undefined) return { kind: "issue", issue: onPrimary };
  const primaryPending =
    primaryEnvironmentId !== null && !input.answered.includes(primaryEnvironmentId);
  if (!input.gaveUp && (primaryPending || !input.loaded)) return { kind: "waiting" };
  const only = matches.length === 1 ? matches[0] : undefined;
  return only === undefined ? { kind: "none" } : { kind: "issue", issue: only };
}

/** The bots of one environment out of the bots of all of them. */
export function botsOfEnvironment(
  entries: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly bot: Bot }>,
  environmentId: EnvironmentId,
): ReadonlyArray<Bot> {
  return entries.filter((entry) => entry.environmentId === environmentId).map((entry) => entry.bot);
}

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

export interface YunooIssueGroup<Issue extends YunooIssue = YunooIssue> {
  readonly status: YunooIssueStatus;
  readonly issues: ReadonlyArray<Issue>;
}

/** Groups in status order, empty ones left out; urgent issues first, then the latest touched. */
export function groupIssuesByStatus<Issue extends YunooIssue>(
  issues: ReadonlyArray<Issue>,
): ReadonlyArray<YunooIssueGroup<Issue>> {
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
    .toSorted((left, right) =>
      filters.order === "created"
        ? right.createdAt.localeCompare(left.createdAt)
        : right.updatedAt.localeCompare(left.updatedAt),
    );
}
