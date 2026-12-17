import type {
  IssueTrackerProjectBinding,
  LinearIssue,
  LinearWorkspace,
  ProjectId,
} from "@yunoo/contracts";
import { issueTrackerBindingScopes } from "@yunoo/contracts";

/**
 * The Linear source of the issues page filters, groups and sorts the server's copy of a workspace
 * on the client, so a change of view costs no request. A filter is a list of conditions that must
 * all hold, each met by any of its values: the shape of a Linear view's `filterData`, whose `and`
 * of `{ field: { in: [...] } }` translates one condition per field.
 */

/** Stands for the viewer in a condition, as Linear's `isMe`. */
export const LINEAR_ME = "me";

export const LINEAR_FILTER_FIELDS = [
  "state",
  "stateType",
  "assignee",
  "creator",
  "subscriber",
  "label",
  "project",
  "milestone",
  "priority",
  "team",
  "cycle",
] as const;
export type LinearFilterField = (typeof LINEAR_FILTER_FIELDS)[number];

/** A record id, a state type, a priority, `LINEAR_ME`, or null for "none". */
export type LinearFilterValue = string | number | null;

export interface LinearIssueCondition {
  readonly field: LinearFilterField;
  /** Any of them; an empty list holds for every issue. */
  readonly values: ReadonlyArray<LinearFilterValue>;
}

/** How long completed and canceled issues stay listed, as Linear's `showCompletedIssues`. */
export type LinearCompletedIssues = "all" | "week" | "none";

export const LINEAR_GROUPINGS = [
  "status",
  "assignee",
  "project",
  "priority",
  "label",
  "milestone",
  "cycle",
  "none",
] as const;
export type LinearIssueGrouping = (typeof LINEAR_GROUPINGS)[number];

export const LINEAR_ORDERINGS = ["priority", "updated", "created", "title", "manual"] as const;
export type LinearIssueOrdering = (typeof LINEAR_ORDERINGS)[number];

/** Linear's built-in views, keyed by its own `ViewType` names. */
export const LINEAR_DEFAULT_VIEWS = [
  { key: "myIssues", conditions: [{ field: "assignee", values: [LINEAR_ME] }] },
  { key: "myIssuesCreatedByMe", conditions: [{ field: "creator", values: [LINEAR_ME] }] },
  { key: "myIssuesSubscribedTo", conditions: [{ field: "subscriber", values: [LINEAR_ME] }] },
  {
    key: "activeIssues",
    conditions: [{ field: "stateType", values: ["unstarted", "started"] }],
  },
  { key: "backlog", conditions: [{ field: "stateType", values: ["backlog"] }] },
  { key: "allIssues", conditions: [] },
  { key: "triage", conditions: [{ field: "stateType", values: ["triage"] }] },
] as const satisfies ReadonlyArray<{
  readonly key: string;
  readonly conditions: ReadonlyArray<LinearIssueCondition>;
}>;
export type LinearDefaultViewKey = (typeof LINEAR_DEFAULT_VIEWS)[number]["key"];

/** The order Linear lists status types in. */
const LINEAR_STATE_TYPES = [
  "triage",
  "started",
  "unstarted",
  "backlog",
  "completed",
  "canceled",
] as const;

/** Urgent first, no priority last. */
export const LINEAR_PRIORITIES = [1, 2, 3, 4, 0] as const;

const CLOSED_TYPES: ReadonlySet<string> = new Set(["completed", "canceled"]);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const typeRank = (type: string) => {
  const index = LINEAR_STATE_TYPES.indexOf(type as (typeof LINEAR_STATE_TYPES)[number]);
  return index === -1 ? LINEAR_STATE_TYPES.length : index;
};
const priorityRank = (priority: number) =>
  LINEAR_PRIORITIES.indexOf(priority as (typeof LINEAR_PRIORITIES)[number]);

/** What an issue holds for a field; "none" is null, so a condition on null finds the empty ones. */
function valuesOf(
  issue: LinearIssue,
  field: LinearFilterField,
  stateTypes: ReadonlyMap<string, string>,
  viewerId: string,
): ReadonlyArray<LinearFilterValue> {
  switch (field) {
    case "state":
      return [issue.stateId];
    case "stateType":
      return [stateTypes.get(issue.stateId) ?? null];
    case "assignee":
      return [issue.assigneeId];
    case "creator":
      return [issue.creatorId];
    case "subscriber":
      return [issue.subscribed ? viewerId : null];
    case "label":
      return issue.labelIds.length === 0 ? [null] : issue.labelIds;
    case "project":
      return [issue.projectId];
    case "milestone":
      return [issue.projectMilestoneId];
    case "priority":
      return [issue.priority];
    case "team":
      return [issue.teamId];
    case "cycle":
      return [issue.cycleId];
  }
}

export interface LinearIssueFilter {
  readonly conditions: ReadonlyArray<LinearIssueCondition>;
  /** Found in the key or the title, whatever the case. */
  readonly text: string;
  readonly completed: LinearCompletedIssues;
}

/** The issues the filter keeps, in the order given. `now` dates "this week". */
export function filterLinearIssues(
  issues: ReadonlyArray<LinearIssue>,
  workspace: Pick<LinearWorkspace, "states" | "viewerId">,
  filter: LinearIssueFilter,
  now: number,
): ReadonlyArray<LinearIssue> {
  const stateTypes = new Map(workspace.states.map((state) => [state.id, state.type]));
  const conditions = filter.conditions
    .filter((condition) => condition.values.length > 0)
    .map((condition) => ({
      field: condition.field,
      values: new Set(
        condition.values.map((value) => (value === LINEAR_ME ? workspace.viewerId : value)),
      ),
    }));
  const text = filter.text.trim().toLowerCase();
  return issues.filter((issue) => {
    const type = stateTypes.get(issue.stateId);
    if (type !== undefined && CLOSED_TYPES.has(type) && filter.completed !== "all") {
      const closedAt = issue.completedAt ?? issue.canceledAt ?? issue.updatedAt;
      if (filter.completed === "none" || Date.parse(closedAt) < now - WEEK_MS) return false;
    }
    if (
      text &&
      !issue.identifier.toLowerCase().includes(text) &&
      !issue.title.toLowerCase().includes(text)
    ) {
      return false;
    }
    return conditions.every(({ field, values }) =>
      valuesOf(issue, field, stateTypes, workspace.viewerId).some((value) => values.has(value)),
    );
  });
}

const newerFirst = (left: string, right: string) => right.localeCompare(left);

/** Sorts a copy; ties fall to the newest update, then the key, so the order never jumps. */
export function sortLinearIssues(
  issues: ReadonlyArray<LinearIssue>,
  ordering: LinearIssueOrdering,
): ReadonlyArray<LinearIssue> {
  const primary = (left: LinearIssue, right: LinearIssue): number => {
    switch (ordering) {
      case "priority":
        return (
          priorityRank(left.priority) - priorityRank(right.priority) ||
          left.prioritySortOrder - right.prioritySortOrder
        );
      case "updated":
        return 0;
      case "created":
        return newerFirst(left.createdAt, right.createdAt);
      case "title":
        return left.title.localeCompare(right.title);
      case "manual":
        return left.sortOrder - right.sortOrder;
    }
  };
  return [...issues].sort(
    (left, right) =>
      primary(left, right) ||
      newerFirst(left.updatedAt, right.updatedAt) ||
      left.identifier.localeCompare(right.identifier),
  );
}

export interface LinearIssueGroup {
  readonly key: string;
  /** The id, priority or state type the group stands for; null gathers the issues without one. */
  readonly value: LinearFilterValue;
  readonly issues: ReadonlyArray<LinearIssue>;
}

/**
 * Splits sorted issues into groups, keeping their order within each, and leaves empty groups out.
 * Statuses of the same type and name merge across teams, as Linear shows them; an issue with
 * several labels shows under each.
 */
export function groupLinearIssues(
  issues: ReadonlyArray<LinearIssue>,
  grouping: LinearIssueGrouping,
  workspace: Pick<
    LinearWorkspace,
    "states" | "users" | "projects" | "milestones" | "labels" | "cycles"
  >,
): ReadonlyArray<LinearIssueGroup> {
  if (grouping === "none") return issues.length === 0 ? [] : [{ key: "all", value: null, issues }];
  const states = new Map(workspace.states.map((state) => [state.id, state]));
  const keysOf = (issue: LinearIssue): ReadonlyArray<LinearFilterValue> => {
    switch (grouping) {
      case "status": {
        const state = states.get(issue.stateId);
        return [state === undefined ? issue.stateId : `${state.type}:${state.name}`];
      }
      case "assignee":
        return [issue.assigneeId];
      case "project":
        return [issue.projectId];
      case "priority":
        return [issue.priority];
      case "label":
        return issue.labelIds.length === 0 ? [null] : issue.labelIds;
      case "milestone":
        return [issue.projectMilestoneId];
      case "cycle":
        return [issue.cycleId];
    }
  };
  const groups = new Map<LinearFilterValue, Array<LinearIssue>>();
  for (const issue of issues) {
    for (const key of keysOf(issue)) {
      const members = groups.get(key);
      if (members === undefined) groups.set(key, [issue]);
      else members.push(issue);
    }
  }
  const rank = groupRank(grouping, workspace);
  return [...groups]
    .map(([key, members]) => ({
      key: String(key),
      // A status group stands for its first state, whose name, type and color it shows.
      value: grouping === "status" ? (members[0]?.stateId ?? null) : key,
      issues: members,
    }))
    .sort((left, right) => {
      if (left.value === null || right.value === null) {
        return Number(left.value === null) - Number(right.value === null);
      }
      return compareRanks(rank(left.value), rank(right.value));
    });
}

type Rank = ReadonlyArray<number | string>;
const compareRanks = (left: Rank, right: Rank): number => {
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const a = left[index] ?? "";
    const b = right[index] ?? "";
    const order =
      typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
    if (order !== 0) return order;
  }
  return 0;
};

/** Where a group sits among its siblings; unknown records come last, by id. */
function groupRank(
  grouping: Exclude<LinearIssueGrouping, "none">,
  workspace: Pick<
    LinearWorkspace,
    "states" | "users" | "projects" | "milestones" | "labels" | "cycles"
  >,
): (value: string | number) => Rank {
  const last = Number.MAX_SAFE_INTEGER;
  const byId = <Item extends { readonly id: string }>(items: ReadonlyArray<Item>) =>
    new Map(items.map((item) => [item.id, item]));
  const states = byId(workspace.states);
  const users = byId(workspace.users);
  const projects = byId(workspace.projects);
  const milestones = byId(workspace.milestones);
  const labels = byId(workspace.labels);
  const cycles = byId(workspace.cycles);
  return (value) => {
    const id = String(value);
    switch (grouping) {
      case "status": {
        const state = states.get(id);
        return state === undefined
          ? [last, id]
          : [typeRank(state.type), state.position, state.name];
      }
      case "priority":
        return [priorityRank(Number(value))];
      case "assignee": {
        const user = users.get(id);
        return user === undefined ? [last, id] : [0, user.displayName || user.name];
      }
      case "project": {
        const project = projects.get(id);
        return project === undefined ? [last, id] : [project.sortOrder, project.name];
      }
      case "label": {
        const label = labels.get(id);
        return label === undefined ? [last, id] : [0, label.name];
      }
      case "milestone": {
        const milestone = milestones.get(id);
        const project = milestone === undefined ? undefined : projects.get(milestone.projectId);
        return milestone === undefined
          ? [last, id]
          : [project?.sortOrder ?? last, project?.name ?? "", milestone.sortOrder];
      }
      case "cycle": {
        const cycle = cycles.get(id);
        return cycle === undefined ? [last, id] : [Date.parse(cycle.startsAt)];
      }
    }
  };
}

/** One entry of the status filter: a status name of one type, with every team's state of it. */
export interface LinearStatusChoice {
  readonly type: string;
  readonly name: string;
  readonly color: string;
  readonly stateIds: ReadonlyArray<string>;
}

/** Every team's statuses, the same name of the same type once, in Linear's order of types. */
export function linearStatusChoices(
  states: LinearWorkspace["states"],
): ReadonlyArray<LinearStatusChoice> {
  const choices = new Map<string, LinearStatusChoice & { readonly position: number }>();
  for (const state of states) {
    const key = `${state.type}:${state.name}`;
    const known = choices.get(key);
    choices.set(
      key,
      known === undefined
        ? {
            type: state.type,
            name: state.name,
            color: state.color,
            stateIds: [state.id],
            position: state.position,
          }
        : { ...known, stateIds: [...known.stateIds, state.id] },
    );
  }
  return [...choices.values()]
    .sort(
      (left, right) =>
        typeRank(left.type) - typeRank(right.type) ||
        left.position - right.position ||
        left.name.localeCompare(right.name),
    )
    .map(({ position: _position, ...choice }) => choice);
}

/**
 * The Yunoo project whose credentials read a Linear issue's detail: one bound to the issue's
 * team with this account, else any bound with the account (it serves other teams read-only),
 * else, for the first account, a project bound to no Linear team. Null when none can.
 */
export function linearDetailProject(input: {
  readonly accountId: string | undefined;
  readonly teamKey: string;
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly bindings: Readonly<Record<ProjectId, IssueTrackerProjectBinding>>;
}): ProjectId | null {
  const linear = (projectId: ProjectId) => {
    const binding = input.bindings[projectId];
    return binding?.tracker === "linear" ? binding : undefined;
  };
  const ownAccount = input.projectIds.filter((projectId) => {
    const binding = linear(projectId);
    return binding !== undefined && binding.accountId === input.accountId;
  });
  const team = input.teamKey.toLowerCase();
  const onTeam = ownAccount.find((projectId) => {
    const binding = linear(projectId);
    return (
      binding !== undefined &&
      issueTrackerBindingScopes(binding).some((scope) => scope.toLowerCase() === team)
    );
  });
  if (onTeam !== undefined) return onTeam;
  if (ownAccount[0] !== undefined) return ownAccount[0];
  if (input.accountId !== undefined) return null;
  return input.projectIds.find((projectId) => linear(projectId) === undefined) ?? null;
}
