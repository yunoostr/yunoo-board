import type { LinearCustomView, LinearFavorite, LinearWorkspace } from "@yunoo/contracts";

import {
  LINEAR_COMPLETED_ISSUES,
  LINEAR_DEFAULT_VIEWS,
  LINEAR_ME,
  type LinearCompletedIssues,
  type LinearDefaultViewKey,
  type LinearFilterField,
  type LinearFilterOperator,
  type LinearFilterValue,
  type LinearIssueFilterNode,
  type LinearIssueGrouping,
  type LinearIssueOrdering,
} from "./linearIssues.ts";

/**
 * A saved Linear view in the Linear source: its `filterData` translated into a filter the client
 * runs on the copy, its display, and where it sits among the viewer's views and favorites.
 */

type Json = LinearCustomView["filterData"];
type JsonObject = { readonly [key: string]: Json };

const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isScalar = (value: Json | undefined): value is string | number =>
  typeof value === "string" || typeof value === "number";

const NOTHING: LinearIssueFilterNode = { or: [] };
const EVERYTHING: LinearIssueFilterNode = { and: [] };

/** Null when any part has no translation. */
const allOf = (parts: ReadonlyArray<LinearIssueFilterNode | null>): LinearIssueFilterNode | null =>
  parts.some((part) => part === null)
    ? null
    : parts.length === 1
      ? (parts[0] ?? null)
      : { and: parts.filter((part) => part !== null) };

const anyOf = (
  field: LinearFilterField,
  values: ReadonlyArray<LinearFilterValue>,
): LinearIssueFilterNode => (values.length === 0 ? NOTHING : { field, values });
/**
 * Linear counts an issue without a value as "other than" any value: `neq` and `nin` on a
 * relation's id (assignee, project) and on labels keep it. Measured against Linear.
 */
const noneOf = (
  field: LinearFilterField,
  values: ReadonlyArray<LinearFilterValue>,
): LinearIssueFilterNode => ({ field, operator: "nin", values });

const NEGATIVE = /^(neq|nin|not[A-Z])/u;
/** Whether a filter compares by "other than" anywhere, which Linear has not been seen to settle. */
const hasNegative = (filter: Json): boolean =>
  Array.isArray(filter)
    ? filter.some(hasNegative)
    : isObject(filter) &&
      Object.entries(filter).some(([key, value]) => NEGATIVE.test(key) || hasNegative(value));

const TEXT_OPERATORS: Readonly<Record<string, LinearFilterOperator>> = {
  contains: "contains",
  notContains: "notContains",
  startsWith: "startsWith",
  notStartsWith: "notStartsWith",
  endsWith: "endsWith",
  notEndsWith: "notEndsWith",
};
const ORDER_OPERATORS: Readonly<Record<string, LinearFilterOperator>> = {
  gt: "gt",
  gte: "gte",
  lt: "lt",
  lte: "lte",
};

/** Splits `containsIgnoreCaseAndAccent` into `contains` and whether case and accents count. */
function textOperator(key: string): {
  readonly operator: LinearFilterOperator;
  readonly ignoreCase: boolean;
  readonly ignoreAccents: boolean;
} | null {
  const bare = key.replace(/IgnoreCase(AndAccent)?$/u, "");
  const operator = TEXT_OPERATORS[bare];
  return operator === undefined
    ? null
    : { operator, ignoreCase: bare !== key, ignoreAccents: key.endsWith("AndAccent") };
}

/**
 * A comparator (`{ eq, in, gt, contains, null… }`) on one field of the issue. On a `nullable`
 * field of the issue itself (an estimate, a date), whether "other than" keeps the issues without
 * a value is not measured, so those go to Linear.
 */
function comparatorNode(
  field: LinearFilterField,
  comparator: Json,
  nullable = false,
): LinearIssueFilterNode | null {
  if (!isObject(comparator)) return null;
  if (nullable && hasNegative(comparator)) return null;
  return allOf(
    Object.entries(comparator).map(([key, value]): LinearIssueFilterNode | null => {
      const ignoreCase = key.endsWith("IgnoreCase");
      switch (key) {
        case "eq":
        case "eqIgnoreCase":
          return isScalar(value) ? { field, values: [value], ignoreCase } : null;
        case "neq":
        case "neqIgnoreCase":
          return isScalar(value) ? { ...noneOf(field, [value]), ignoreCase } : null;
        case "in":
        case "nin": {
          if (!Array.isArray(value) || !value.every(isScalar)) return null;
          return key === "in" ? anyOf(field, value) : noneOf(field, value);
        }
        case "null":
          return value === true
            ? { field, values: [null] }
            : value === false
              ? { field, operator: "nin", values: [null] }
              : null;
        case "and":
        case "or": {
          if (!Array.isArray(value)) return null;
          const parts = value.map((part) => comparatorNode(field, part, nullable));
          if (parts.some((part) => part === null)) return null;
          const nodes = parts.filter((part) => part !== null);
          return key === "and" ? { and: nodes } : { or: nodes };
        }
        default: {
          const order = ORDER_OPERATORS[key];
          if (order !== undefined && isScalar(value)) {
            return { field, operator: order, values: [value] };
          }
          const text = textOperator(key);
          return text !== null && typeof value === "string"
            ? {
                field,
                operator: text.operator,
                values: [value],
                ignoreCase: text.ignoreCase,
                ignoreAccents: text.ignoreAccents,
              }
            : null;
        }
      }
    }),
  );
}

const withoutAccents = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "");

/** Booleans compared as numbers, so `isMe` and `active` read 1 for true. */
const booleanComparator = (comparator: Json): Json =>
  isObject(comparator)
    ? Object.fromEntries(
        Object.entries(comparator).map(([key, value]) => [
          key,
          typeof value === "boolean" ? Number(value) : value,
        ]),
      )
    : comparator;

/** Whether a record's own value meets a comparator; null for a key this does not know. */
function scalarMatches(comparator: Json, held: string | number | null): boolean | null {
  const numeric = booleanComparator(comparator);
  if (!isObject(numeric)) return null;
  let result = true;
  for (const [key, value] of Object.entries(numeric)) {
    const ignoreCase = key.includes("IgnoreCase");
    const ignoreAccents = key.endsWith("AndAccent");
    const norm = (candidate: string | number | null) => {
      if (typeof candidate !== "string") return candidate;
      const text = ignoreAccents ? withoutAccents(candidate) : candidate;
      return ignoreCase ? text.toLowerCase() : text;
    };
    const mine = norm(held);
    let holds: boolean;
    if (key === "null" && typeof value === "boolean") holds = (held === null) === value;
    else if ((key === "eq" || key === "eqIgnoreCase") && isScalar(value))
      holds = mine === norm(value);
    else if ((key === "neq" || key === "neqIgnoreCase") && isScalar(value))
      holds = mine !== null && mine !== norm(value);
    else if ((key === "in" || key === "nin") && Array.isArray(value) && value.every(isScalar)) {
      const found = value.some((candidate) => norm(candidate) === mine);
      holds = key === "in" ? found : mine !== null && !found;
    } else if (ORDER_OPERATORS[key] !== undefined && isScalar(value)) {
      if (mine === null) holds = false;
      else if (key === "gt") holds = mine > value;
      else if (key === "gte") holds = mine >= value;
      else if (key === "lt") holds = mine < value;
      else holds = mine <= value;
    } else {
      const text = textOperator(key);
      if (text === null || typeof value !== "string") return null;
      if (typeof mine !== "string") holds = false;
      else {
        const goal = String(norm(value));
        const found = /contains/iu.test(text.operator)
          ? mine.includes(goal)
          : /startsWith/iu.test(text.operator)
            ? mine.startsWith(goal)
            : mine.endsWith(goal);
        holds = text.operator.startsWith("not") ? !found : found;
      }
    }
    result &&= holds;
  }
  return result;
}

interface RecordKind<Item extends { readonly id: string }> {
  readonly records: ReadonlyArray<Item>;
  /** The record's own fields a filter may compare. */
  readonly fields: Readonly<Record<string, (record: Item) => string | number | null>>;
  /** Fields pointing at another record, as a state's team: the ids they may point at. */
  readonly relations?: Readonly<
    Record<
      string,
      {
        readonly of: (record: Item) => string | null;
        readonly matching: (filter: Json) => ReadonlySet<string> | null;
      }
    >
  >;
}

/** The ids of the records a record filter keeps; null for a key this does not know. */
function recordIds<Item extends { readonly id: string }>(
  kind: RecordKind<Item>,
  filter: Json,
): ReadonlySet<string> | null {
  if (!isObject(filter)) return null;
  let kept: ReadonlyArray<Item> = kind.records;
  for (const [key, value] of Object.entries(filter)) {
    if (key === "and" || key === "or") {
      if (!Array.isArray(value)) return null;
      const sets = value.map((part) => recordIds(kind, part));
      if (sets.some((set) => set === null)) return null;
      const match = (record: Item) =>
        key === "and"
          ? sets.every((set) => set?.has(record.id) === true)
          : sets.some((set) => set?.has(record.id) === true);
      kept = kept.filter(match);
      continue;
    }
    const relation = kind.relations?.[key];
    if (relation !== undefined) {
      const ids = relation.matching(value);
      if (ids === null) return null;
      kept = kept.filter((record) => {
        const id = relation.of(record);
        return id !== null && ids.has(id);
      });
      continue;
    }
    const read = key === "id" ? (record: Item) => record.id : kind.fields[key];
    if (read === undefined) return null;
    const decided = kept.map((record) => scalarMatches(value, read(record)));
    if (decided.some((holds) => holds === null)) return null;
    kept = kept.filter((_, index) => decided[index] === true);
  }
  return new Set(kept.map((record) => record.id));
}

/**
 * A filter on a record the issue points at, as `assignee` or `state`. On a `nullable` one, "other
 * than" by the record's own fields (a name…) is not measured against issues without one, so it
 * goes to Linear; by id it keeps them, as Linear does.
 */
function relationNode<Item extends { readonly id: string }>(
  field: LinearFilterField,
  filter: Json,
  kind: RecordKind<Item> | null,
  nullable: boolean,
  isMe = false,
): LinearIssueFilterNode | null {
  if (!isObject(filter)) return null;
  return allOf(
    Object.entries(filter).map(([key, value]): LinearIssueFilterNode | null => {
      if (key === "null") return comparatorNode(field, { null: value });
      if (key === "id") return comparatorNode(field, value);
      if (key === "and" || key === "or") {
        if (!Array.isArray(value)) return null;
        const parts = value.map((part) => relationNode(field, part, kind, nullable, isMe));
        if (parts.some((part) => part === null)) return null;
        const nodes = parts.filter((part) => part !== null);
        return key === "and" ? { and: nodes } : { or: nodes };
      }
      if (key === "isMe" && isMe) {
        // As a number, 1 is the viewer and 0 anyone else.
        const me = scalarMatches(value, 1);
        const notMe = scalarMatches(value, 0);
        if (me === null || notMe === null) return null;
        return me && !notMe
          ? anyOf(field, [LINEAR_ME])
          : !me && notMe
            ? // "Not me" leaves out issues without anyone, as Linear does.
              { field, operator: "nin", values: [LINEAR_ME, null] }
            : null;
      }
      if (kind === null || (nullable && hasNegative(value))) return null;
      const ids = recordIds(kind, { [key]: value });
      return ids === null ? null : anyOf(field, [...ids]);
    }),
  );
}

/** The `filterData` keys on a date of the issue, and the field each compares. */
const DATE_KEYS: Readonly<Record<string, LinearFilterField>> = {
  createdAt: "createdAt",
  updatedAt: "updatedAt",
  startedAt: "startedAt",
  completedAt: "completedAt",
  canceledAt: "canceledAt",
  dueDate: "dueDate",
};

/**
 * A Linear `IssueFilter` (a view's `filterData`) as a filter on the copy. Records named rather
 * than pointed at by id (a status by name or type, a label by name) are looked up in the
 * workspace. Null when a key has no translation here: Linear then lists the view's issues.
 */
export function translateLinearFilter(
  filterData: Json,
  workspace: LinearWorkspace,
): LinearIssueFilterNode | null {
  if (filterData === null) return EVERYTHING;
  if (!isObject(filterData)) return null;
  const teams: RecordKind<LinearWorkspace["teams"][number]> = {
    records: workspace.teams,
    fields: { key: (team) => team.key, name: (team) => team.name },
  };
  const teamIds = (filter: Json) => recordIds(teams, filter);
  const users: RecordKind<LinearWorkspace["users"][number]> = {
    records: workspace.users,
    fields: {
      name: (user) => user.name,
      displayName: (user) => user.displayName,
      active: (user) => Number(user.active),
    },
  };
  const states: RecordKind<LinearWorkspace["states"][number]> = {
    records: workspace.states,
    fields: {
      name: (state) => state.name,
      type: (state) => state.type,
      position: (state) => state.position,
    },
    relations: { team: { of: (state) => state.teamId, matching: teamIds } },
  };
  const projectStatuses: RecordKind<LinearWorkspace["projectStatuses"][number]> = {
    records: workspace.projectStatuses,
    fields: { name: (status) => status.name, type: (status) => status.type },
  };
  const projects: RecordKind<LinearWorkspace["projects"][number]> = {
    records: workspace.projects,
    fields: { name: (project) => project.name, priority: (project) => project.priority },
    relations: {
      status: {
        of: (project) => project.statusId,
        matching: (filter) => recordIds(projectStatuses, filter),
      },
    },
  };
  const milestones: RecordKind<LinearWorkspace["milestones"][number]> = {
    records: workspace.milestones,
    fields: { name: (milestone) => milestone.name },
    relations: {
      project: {
        of: (milestone) => milestone.projectId,
        matching: (filter) => recordIds(projects, filter),
      },
    },
  };
  const cycles: RecordKind<LinearWorkspace["cycles"][number]> = {
    records: workspace.cycles,
    fields: { number: (cycle) => cycle.number, name: (cycle) => cycle.name },
    relations: { team: { of: (cycle) => cycle.teamId, matching: teamIds } },
  };
  const labels: RecordKind<LinearWorkspace["labels"][number]> = {
    records: workspace.labels,
    fields: { name: (label) => label.name, isGroup: (label) => Number(label.isGroup) },
    relations: {
      parent: { of: (label) => label.parentId, matching: (filter) => recordIds(labels, filter) },
      team: { of: (label) => label.teamId, matching: teamIds },
    },
  };

  const labelsNode = (filter: Json): LinearIssueFilterNode | null => {
    if (!isObject(filter)) return null;
    return allOf(
      Object.entries(filter).map(([key, value]): LinearIssueFilterNode | null => {
        switch (key) {
          case "some": {
            const ids = recordIds(labels, value);
            if (ids === null) return null;
            if (!hasNegative(value)) return anyOf("label", [...ids]);
            // "Some label other than X" keeps issues without labels too, measured against
            // Linear for a label's id; by its name or group, it goes to Linear.
            const byId = isObject(value) && Object.keys(value).length === 1 && "id" in value;
            return byId ? anyOf("label", [...ids, null]) : null;
          }
          case "every": {
            const ids = recordIds(labels, value);
            if (ids === null) return null;
            const others = workspace.labels.filter((label) => !ids.has(label.id));
            // No label at all holds for "every" as well.
            return others.length === 0
              ? EVERYTHING
              : { field: "label", operator: "nin", values: others.map((label) => label.id) };
          }
          // `labels: { null: true }` finds no issue in Linear, even one without labels: unclear,
          // so it goes to Linear with any other key.
          case "and":
          case "or": {
            if (!Array.isArray(value)) return null;
            const parts = value.map(labelsNode);
            if (parts.some((part) => part === null)) return null;
            const nodes = parts.filter((part) => part !== null);
            return key === "and" ? { and: nodes } : { or: nodes };
          }
          default:
            return null;
        }
      }),
    );
  };

  /** Only whether the viewer follows an issue is in the copy. */
  const subscribersNode = (filter: Json): LinearIssueFilterNode | null => {
    if (!isObject(filter)) return null;
    const viewer = isObject(filter["some"]) ? filter["some"] : filter;
    if (Object.keys(viewer).length !== 1 || viewer["isMe"] === undefined) return null;
    const isMe = viewer["isMe"];
    return scalarMatches(isMe, 1) === true && scalarMatches(isMe, 0) === false
      ? anyOf("subscriber", [LINEAR_ME])
      : null;
  };

  const issueNode = (filter: Json): LinearIssueFilterNode | null => {
    if (!isObject(filter)) return null;
    return allOf(
      Object.entries(filter).map(([key, value]): LinearIssueFilterNode | null => {
        const dateField = DATE_KEYS[key];
        if (dateField !== undefined) {
          return comparatorNode(
            dateField,
            value,
            dateField !== "createdAt" && dateField !== "updatedAt",
          );
        }
        switch (key) {
          case "and":
          case "or": {
            if (!Array.isArray(value)) return null;
            const parts = value.map(issueNode);
            if (parts.some((part) => part === null)) return null;
            const nodes = parts.filter((part) => part !== null);
            return key === "and" ? { and: nodes } : { or: nodes };
          }
          case "id":
            return comparatorNode("issue", value);
          case "number":
          case "priority":
          case "title":
            return comparatorNode(key, value);
          case "estimate":
            return comparatorNode(key, value, true);
          case "state":
            return relationNode("state", value, states, false);
          case "team":
            return relationNode("team", value, teams, false);
          case "assignee":
          case "creator":
            return relationNode(key, value, users, true, true);
          case "project":
            return relationNode("project", value, projects, true);
          case "projectMilestone":
            return relationNode("milestone", value, milestones, true);
          case "cycle":
            return relationNode("cycle", value, cycles, true);
          case "parent":
            return relationNode("parent", value, null, true);
          case "labels":
            return labelsNode(value);
          case "subscribers":
            return subscribersNode(value);
          default:
            return null;
        }
      }),
    );
  };

  return issueNode(filterData);
}

/**
 * The issues a view keeps, from its `filterData` and, for a team's view, its team, which
 * `filterData` leaves out. Null when Linear must list them (see `translateLinearFilter`).
 */
export function linearViewFilter(
  view: LinearCustomView,
  workspace: LinearWorkspace,
): LinearIssueFilterNode | null {
  const own = translateLinearFilter(view.filterData, workspace);
  if (own === null) return null;
  return view.teamId === null ? own : { and: [{ field: "team", values: [view.teamId] }, own] };
}

export interface LinearViewDisplay {
  readonly layout: "list" | "board";
  readonly grouping: LinearIssueGrouping;
  /** The board's rows, each holding every column. */
  readonly subGrouping: LinearIssueGrouping;
  /** Whether groups without issues show; null leaves it to the layout. */
  readonly emptyGroups: boolean | null;
  readonly ordering: LinearIssueOrdering;
  /** The ordering the other way round from its own (oldest first, Z to A…). */
  readonly reversed: boolean;
  readonly completed: LinearCompletedIssues;
  readonly subIssues: boolean;
}

const GROUPINGS: Readonly<Record<string, LinearIssueGrouping>> = {
  workflowState: "status",
  status: "status",
  assignee: "assignee",
  project: "project",
  priority: "priority",
  label: "label",
  labels: "label",
  projectMilestone: "milestone",
  milestone: "milestone",
  cycle: "cycle",
  noGrouping: "none",
  none: "none",
};
const ORDERINGS: Readonly<Record<string, LinearIssueOrdering>> = {
  priority: "priority",
  manual: "manual",
  title: "title",
  createdAt: "created",
  updatedAt: "updated",
};
/** Which way each ordering runs on its own, in Linear's words. */
const OWN_DIRECTION: Readonly<Record<LinearIssueOrdering, string | null>> = {
  created: "desc",
  updated: "desc",
  title: "asc",
  manual: "asc",
  // ponytail: Linear's direction for priority is not documented; urgent first always.
  priority: null,
};

/**
 * How a view shows its issues. The viewer's own preferences win over the workspace's, which win
 * over the view's; a value this does not show (a grouping by team…) falls to Linear's default.
 */
export function linearViewDisplay(view: LinearCustomView): LinearViewDisplay {
  const layers = [view.userPreferences, view.organizationPreferences, view.values];
  const pick = <Key extends keyof NonNullable<LinearCustomView["values"]>>(key: Key) => {
    for (const layer of layers) {
      const value = layer?.[key];
      if (value !== null && value !== undefined) return value;
    }
    return null;
  };
  const ordering = ORDERINGS[pick("viewOrdering") ?? ""] ?? "priority";
  const direction = pick("viewOrderingDirection");
  const own = OWN_DIRECTION[ordering];
  const completed = pick("showCompletedIssues");
  return {
    layout: pick("layout") === "board" ? "board" : "list",
    grouping: GROUPINGS[pick("issueGrouping") ?? ""] ?? "status",
    subGrouping: GROUPINGS[pick("issueSubGrouping") ?? ""] ?? "none",
    emptyGroups: pick("showEmptyGroups"),
    ordering,
    reversed: own !== null && direction !== null && direction !== own,
    completed: LINEAR_COMPLETED_ISSUES.find((value) => value === completed) ?? "all",
    subIssues: pick("showSubIssues") ?? true,
  };
}

/** One entry of the viewer's favorites. */
export type LinearFavoriteEntry =
  | { readonly kind: "view"; readonly id: string; readonly view: LinearCustomView }
  | {
      readonly kind: "builtIn";
      readonly id: string;
      readonly viewType: LinearDefaultViewKey;
      readonly teamId: string | null;
    }
  | { readonly kind: "project"; readonly id: string; readonly projectId: string }
  | { readonly kind: "cycle"; readonly id: string; readonly cycleId: string }
  | {
      readonly kind: "folder";
      readonly id: string;
      readonly name: string;
      readonly entries: ReadonlyArray<LinearFavoriteEntry>;
    };

/** The viewer's views grouped as Linear's sidebar shows them. Hidden views sit apart. */
export interface LinearViewSections {
  readonly favorites: ReadonlyArray<LinearFavoriteEntry>;
  /** Issue views of each team, in the workspace's order of teams. */
  readonly teams: ReadonlyArray<{
    readonly teamId: string;
    readonly views: ReadonlyArray<LinearCustomView>;
  }>;
  /** Issue views of no team, only the viewer sees. */
  readonly personal: ReadonlyArray<LinearCustomView>;
  /** Issue views of no team, shared with the workspace. */
  readonly shared: ReadonlyArray<LinearCustomView>;
  /** Views listing projects, which the Linear source cannot show yet. */
  readonly projects: ReadonlyArray<LinearCustomView>;
  readonly hidden: ReadonlyArray<LinearCustomView>;
}

const DEFAULT_KEYS: ReadonlySet<string> = new Set(LINEAR_DEFAULT_VIEWS.map((view) => view.key));
const isDefaultKey = (key: string): key is LinearDefaultViewKey => DEFAULT_KEYS.has(key);

export function linearViewSections(
  workspace: Pick<LinearWorkspace, "views" | "favorites" | "teams">,
  hidden: ReadonlySet<string>,
): LinearViewSections {
  const byName = (left: LinearCustomView, right: LinearCustomView) =>
    left.name.localeCompare(right.name);
  const shown = workspace.views.filter((view) => !hidden.has(view.id)).sort(byName);
  const issueViews = shown.filter((view) => view.modelName === "Issue");
  const views = new Map(shown.map((view) => [view.id, view]));

  const children = new Map<string | null, Array<LinearFavorite>>();
  for (const favorite of workspace.favorites) {
    const siblings = children.get(favorite.parentId);
    if (siblings === undefined) children.set(favorite.parentId, [favorite]);
    else siblings.push(favorite);
  }
  const entriesUnder = (parentId: string | null): ReadonlyArray<LinearFavoriteEntry> =>
    [...(children.get(parentId) ?? [])]
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .flatMap((favorite): ReadonlyArray<LinearFavoriteEntry> => {
        const view = favorite.customViewId === null ? undefined : views.get(favorite.customViewId);
        if (view !== undefined) {
          return view.modelName === "Issue" ? [{ kind: "view", id: favorite.id, view }] : [];
        }
        const viewType = favorite.predefinedViewType;
        if (viewType !== null && isDefaultKey(viewType)) {
          return [
            { kind: "builtIn", id: favorite.id, viewType, teamId: favorite.predefinedViewTeamId },
          ];
        }
        if (favorite.projectId !== null) {
          return [{ kind: "project", id: favorite.id, projectId: favorite.projectId }];
        }
        if (favorite.cycleId !== null) {
          return [{ kind: "cycle", id: favorite.id, cycleId: favorite.cycleId }];
        }
        if (favorite.folderName !== null) {
          const entries = entriesUnder(favorite.id);
          return entries.length === 0
            ? []
            : [{ kind: "folder", id: favorite.id, name: favorite.folderName, entries }];
        }
        // A favorite issue, document or label: not a list of issues this source shows.
        return [];
      });

  return {
    favorites: entriesUnder(null),
    teams: workspace.teams.flatMap((team) => {
      const own = issueViews.filter((view) => view.teamId === team.id);
      return own.length === 0 ? [] : [{ teamId: team.id, views: own }];
    }),
    personal: issueViews.filter((view) => view.teamId === null && !view.shared),
    shared: issueViews.filter((view) => view.teamId === null && view.shared),
    projects: shown.filter((view) => view.modelName !== "Issue"),
    hidden: workspace.views.filter((view) => hidden.has(view.id)).sort(byName),
  };
}
