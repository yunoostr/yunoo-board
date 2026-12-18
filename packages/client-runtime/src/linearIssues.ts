import type {
  IssueTrackerProjectBinding,
  LinearIssue,
  LinearWorkspace,
  ProjectId,
} from "@yunoo/contracts";
import { issueTrackerBindingScopes } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";

/**
 * The Linear source of the issues page filters, groups and sorts the server's copy of a workspace
 * on the client, so a change of view costs no request. A filter is a tree of conditions under
 * `and` and `or`, each comparing one field of the issue: the shape of a Linear view's
 * `filterData`, which `linearViews.ts` translates.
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
  "parent",
  /** The issue's own id. */
  "issue",
  "number",
  "estimate",
  "title",
  "createdAt",
  "updatedAt",
  "startedAt",
  "completedAt",
  "canceledAt",
  "dueDate",
] as const;
export type LinearFilterField = (typeof LINEAR_FILTER_FIELDS)[number];

/** Fields holding an instant, compared in time; `dueDate` by the day. */
const DATE_FIELDS: ReadonlySet<LinearFilterField> = new Set([
  "createdAt",
  "updatedAt",
  "startedAt",
  "completedAt",
  "canceledAt",
  "dueDate",
]);

/**
 * A record id, a state type, a priority, `LINEAR_ME`, a text, or null for "none". A date is an
 * ISO instant or day, or an ISO duration from now, as `-P2W`, the way Linear writes both.
 */
export type LinearFilterValue = string | number | null;

/**
 * `in` holds when the issue has any of the values, `nin` when it has none of them. The orderings
 * and the text operators compare the issue's value, when it has one, with the first value.
 */
export type LinearFilterOperator =
  | "in"
  | "nin"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "notContains"
  | "startsWith"
  | "notStartsWith"
  | "endsWith"
  | "notEndsWith";

export interface LinearIssueCondition {
  readonly field: LinearFilterField;
  /** `in` when absent. */
  readonly operator?: LinearFilterOperator | undefined;
  /** For `in`, an empty list holds for every issue. */
  readonly values: ReadonlyArray<LinearFilterValue>;
  /** Text compares whatever the case. */
  readonly ignoreCase?: boolean | undefined;
  /** Text compares whatever the accents. */
  readonly ignoreAccents?: boolean | undefined;
}

/** A condition, or nodes that must all (`and`) or any (`or`) hold. An empty `or` holds for none. */
export type LinearIssueFilterNode =
  | LinearIssueCondition
  | { readonly and: ReadonlyArray<LinearIssueFilterNode> }
  | { readonly or: ReadonlyArray<LinearIssueFilterNode> };

/** How long completed and canceled issues stay listed, as Linear's `showCompletedIssues`. */
export const LINEAR_COMPLETED_ISSUES = ["all", "day", "week", "month", "none"] as const;
export type LinearCompletedIssues = (typeof LINEAR_COMPLETED_ISSUES)[number];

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
const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back a closed issue stays listed. */
const COMPLETED_WINDOW: Record<Exclude<LinearCompletedIssues, "all" | "none">, number> = {
  day: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
};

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
    case "parent":
      return [issue.parentId];
    case "issue":
      return [issue.id];
    case "number":
      return [issue.number];
    case "estimate":
      return [issue.estimate];
    case "title":
      return [issue.title];
    case "createdAt":
    case "updatedAt":
    case "startedAt":
    case "completedAt":
    case "canceledAt":
    case "dueDate":
      return [issue[field]];
  }
}

const ISO_DURATION =
  /^(-)?P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/u;

/** An ISO instant, day or duration from `now` in epoch milliseconds; NaN when it is none. */
export function linearDateValue(value: string, now: number): number {
  const duration = ISO_DURATION.exec(value);
  if (duration === null || value === "P" || value === "-P") return Date.parse(value);
  const [, minus, years, months, weeks, days, hours, minutes, seconds] = duration;
  const sign = minus === undefined ? 1 : -1;
  const count = (part: string | undefined) => sign * Number(part ?? 0);
  return DateTime.toEpochMillis(
    DateTime.add(DateTime.makeUnsafe(now), {
      years: count(years),
      months: count(months),
      weeks: count(weeks),
      days: count(days),
      hours: count(hours),
      minutes: count(minutes),
      seconds: count(seconds),
    }),
  );
}

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/u;
/** The day an instant falls on where the viewer is, as `2026-12-31`. */
const localDay = (millis: number) =>
  DateTime.formatIsoDate(DateTime.setZone(DateTime.makeUnsafe(millis), DateTime.zoneMakeLocal()));
const withoutAccents = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "");

type Comparable = string | number | null;

/** The node as a test of one issue, its values worked out once. */
function compileNode(
  node: LinearIssueFilterNode,
  context: {
    readonly stateTypes: ReadonlyMap<string, string>;
    readonly viewerId: string;
    readonly now: number;
  },
): (issue: LinearIssue) => boolean {
  if ("and" in node) {
    const tests = node.and.map((child) => compileNode(child, context));
    return (issue) => tests.every((test) => test(issue));
  }
  if ("or" in node) {
    const tests = node.or.map((child) => compileNode(child, context));
    return (issue) => tests.some((test) => test(issue));
  }
  const { field, values } = node;
  const operator = node.operator ?? "in";
  const date = DATE_FIELDS.has(field);
  const day = field === "dueDate";
  const normalize = (value: LinearFilterValue, wanted: boolean): Comparable => {
    if (value === null) return null;
    if (wanted && value === LINEAR_ME) return context.viewerId;
    if (day && typeof value === "string") {
      // A due date is a calendar day; an instant or a duration counts by the viewer's day.
      return CALENDAR_DAY.test(value) ? value : localDay(linearDateValue(value, context.now));
    }
    if (date && typeof value === "string") {
      return wanted ? linearDateValue(value, context.now) : Date.parse(value);
    }
    if (typeof value !== "string") return value;
    const text = node.ignoreAccents === true ? withoutAccents(value) : value;
    return node.ignoreCase === true ? text.toLowerCase() : text;
  };
  const held = (issue: LinearIssue) =>
    valuesOf(issue, field, context.stateTypes, context.viewerId).map((value) =>
      normalize(value, false),
    );
  if (operator === "in" || operator === "nin") {
    if (operator === "in" && values.length === 0) return () => true;
    const wanted = new Set(values.map((value) => normalize(value, true)));
    const found = (issue: LinearIssue) => held(issue).some((value) => wanted.has(value));
    return operator === "in" ? found : (issue) => !found(issue);
  }
  const target = normalize(values[0] ?? null, true);
  if (target === null) return () => false;
  const compare = (value: Comparable): boolean => {
    if (value === null) return false;
    const text = String(value);
    const goal = String(target);
    switch (operator) {
      case "gt":
        return value > target;
      case "gte":
        return value >= target;
      case "lt":
        return value < target;
      case "lte":
        return value <= target;
      case "contains":
        return text.includes(goal);
      case "notContains":
        return !text.includes(goal);
      case "startsWith":
        return text.startsWith(goal);
      case "notStartsWith":
        return !text.startsWith(goal);
      case "endsWith":
        return text.endsWith(goal);
      case "notEndsWith":
        return !text.endsWith(goal);
    }
  };
  return (issue) => held(issue).some(compare);
}

export interface LinearIssueFilter {
  /** Each must hold. */
  readonly conditions: ReadonlyArray<LinearIssueFilterNode>;
  /** Found in the key or the title, whatever the case. */
  readonly text: string;
  readonly completed: LinearCompletedIssues;
  /** False leaves sub-issues out, as Linear's `showSubIssues`. */
  readonly subIssues?: boolean | undefined;
}

/** The issues the filter keeps, in the order given. `now` dates "this week" and durations. */
export function filterLinearIssues(
  issues: ReadonlyArray<LinearIssue>,
  workspace: Pick<LinearWorkspace, "states" | "viewerId">,
  filter: LinearIssueFilter,
  now: number,
): ReadonlyArray<LinearIssue> {
  const stateTypes = new Map(workspace.states.map((state) => [state.id, state.type]));
  const test = compileNode(
    { and: filter.conditions },
    { stateTypes, viewerId: workspace.viewerId, now },
  );
  const text = filter.text.trim().toLowerCase();
  const { completed } = filter;
  return issues.filter((issue) => {
    const type = stateTypes.get(issue.stateId);
    if (type !== undefined && CLOSED_TYPES.has(type) && completed !== "all") {
      const closedAt = issue.completedAt ?? issue.canceledAt ?? issue.updatedAt;
      if (completed === "none" || Date.parse(closedAt) < now - COMPLETED_WINDOW[completed]) {
        return false;
      }
    }
    if (filter.subIssues === false && issue.parentId !== null) return false;
    if (
      text &&
      !issue.identifier.toLowerCase().includes(text) &&
      !issue.title.toLowerCase().includes(text)
    ) {
      return false;
    }
    return test(issue);
  });
}

const newerFirst = (left: string, right: string) => right.localeCompare(left);

/**
 * Sorts a copy; ties fall to the newest update, then the key, so the order never jumps. Each
 * ordering has its own way round (newest, A to Z, urgent first); `reversed` turns it over.
 */
export function sortLinearIssues(
  issues: ReadonlyArray<LinearIssue>,
  ordering: LinearIssueOrdering,
  reversed = false,
): ReadonlyArray<LinearIssue> {
  const primary = (left: LinearIssue, right: LinearIssue): number => {
    switch (ordering) {
      case "priority":
        return (
          priorityRank(left.priority) - priorityRank(right.priority) ||
          left.prioritySortOrder - right.prioritySortOrder
        );
      case "updated":
        return newerFirst(left.updatedAt, right.updatedAt);
      case "created":
        return newerFirst(left.createdAt, right.createdAt);
      case "title":
        return left.title.localeCompare(right.title);
      case "manual":
        return left.sortOrder - right.sortOrder;
    }
  };
  const way = reversed ? -1 : 1;
  return [...issues].sort(
    (left, right) =>
      way * primary(left, right) ||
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

/** What a change to some issues may set, from the copy, as Linear's own menus offer it. */
export interface LinearIssueActionChoices {
  /** The statuses of the issues' teams; a name several teams share stands for each team's. */
  readonly states: ReadonlyArray<LinearStatusChoice>;
  readonly users: LinearWorkspace["users"];
  /** Projects every issue's team works on, with their milestones. */
  readonly projects: LinearWorkspace["projects"];
  readonly milestones: LinearWorkspace["milestones"];
  /** Workspace labels, and the team's own when every issue is of one team. */
  readonly labels: LinearWorkspace["labels"];
}

export function linearIssueActionChoices(
  workspace: LinearWorkspace,
  issues: ReadonlyArray<LinearIssue>,
): LinearIssueActionChoices {
  const teams = new Set(issues.map((issue) => issue.teamId));
  const [onlyTeam] = teams.size === 1 ? teams : [];
  const projects = workspace.projects
    .filter((project) => [...teams].every((team) => project.teamIds.includes(team)))
    .sort((left, right) => left.sortOrder - right.sortOrder);
  const projectIds = new Set(projects.map((project) => project.id));
  return {
    states: linearStatusChoices(workspace.states.filter((state) => teams.has(state.teamId))),
    users: workspace.users
      .filter((user) => user.active)
      .sort((left, right) => left.name.localeCompare(right.name)),
    projects,
    milestones: workspace.milestones
      .filter((milestone) => projectIds.has(milestone.projectId))
      .sort((left, right) => left.sortOrder - right.sortOrder),
    labels: workspace.labels
      .filter((label) => !label.isGroup && (label.teamId === null || label.teamId === onlyTeam))
      .sort((left, right) => left.name.localeCompare(right.name)),
  };
}

/** The issues from one to another in the list's order, both included, as a Shift+click picks. */
export function linearIssueRange(
  order: ReadonlyArray<LinearIssue>,
  fromId: string,
  toId: string,
): ReadonlyArray<string> {
  const from = order.findIndex((issue) => issue.id === fromId);
  const to = order.findIndex((issue) => issue.id === toId);
  if (to === -1) return [];
  if (from === -1) return [toId];
  return order.slice(Math.min(from, to), Math.max(from, to) + 1).map((issue) => issue.id);
}
