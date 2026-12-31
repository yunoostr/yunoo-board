import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { IsoDateTime, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { IssueTrackerAccountId } from "./issue.ts";

/**
 * A connected Linear workspace as the server copies it, apart from `IssueSummary`, which every
 * tracker shares. Records point at each other by Linear id. Linear's open-ended values (state,
 * view and favorite types) stay strings, so one Linear adds later still decodes.
 */

const LinearId = Schema.String;
const NullableId = Schema.NullOr(LinearId);
const NullableString = Schema.NullOr(Schema.String);
/** A calendar date, as `2026-12-31`. */
const TimelessDate = Schema.NullOr(Schema.String);

export const LinearOrganization = Schema.Struct({
  id: LinearId,
  name: Schema.String,
  /** The first path segment of the workspace's links. */
  urlKey: Schema.String,
});
export type LinearOrganization = typeof LinearOrganization.Type;

export const LinearTeam = Schema.Struct({
  id: LinearId,
  key: Schema.String,
  name: Schema.String,
  icon: NullableString,
  color: NullableString,
  cyclesEnabled: Schema.Boolean,
  triageEnabled: Schema.Boolean,
});
export type LinearTeam = typeof LinearTeam.Type;

/** A team's own status. `type` is `triage`, `backlog`, `unstarted`, `started`, `completed`, `canceled`. */
export const LinearWorkflowState = Schema.Struct({
  id: LinearId,
  teamId: LinearId,
  name: Schema.String,
  type: Schema.String,
  color: Schema.String,
  position: Schema.Number,
});
export type LinearWorkflowState = typeof LinearWorkflowState.Type;

/** A label of one team, or of the whole workspace when `teamId` is null. */
export const LinearLabel = Schema.Struct({
  id: LinearId,
  name: Schema.String,
  color: Schema.String,
  teamId: NullableId,
  parentId: NullableId,
  isGroup: Schema.Boolean,
});
export type LinearLabel = typeof LinearLabel.Type;

export const LinearUser = Schema.Struct({
  id: LinearId,
  name: Schema.String,
  displayName: Schema.String,
  avatarUrl: NullableString,
  active: Schema.Boolean,
});
export type LinearUser = typeof LinearUser.Type;

/** `type` is `backlog`, `planned`, `started`, `paused`, `completed` or `canceled`. */
export const LinearProjectStatus = Schema.Struct({
  id: LinearId,
  name: Schema.String,
  type: Schema.String,
  color: Schema.String,
  position: Schema.Number,
});
export type LinearProjectStatus = typeof LinearProjectStatus.Type;

export const LinearProject = Schema.Struct({
  id: LinearId,
  name: Schema.String,
  icon: NullableString,
  color: Schema.String,
  url: Schema.String,
  statusId: LinearId,
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority: Schema.Number,
  leadId: NullableId,
  teamIds: Schema.Array(LinearId),
  startDate: TimelessDate,
  targetDate: TimelessDate,
  /** Linear's own figure, from 0 to 1. */
  progress: Schema.Number,
  sortOrder: Schema.Number,
});
export type LinearProject = typeof LinearProject.Type;

export const LinearProjectMilestone = Schema.Struct({
  id: LinearId,
  projectId: LinearId,
  name: Schema.String,
  targetDate: TimelessDate,
  progress: Schema.Number,
  sortOrder: Schema.Number,
});
export type LinearProjectMilestone = typeof LinearProjectMilestone.Type;

export const LinearCycle = Schema.Struct({
  id: LinearId,
  teamId: LinearId,
  number: Schema.Number,
  name: NullableString,
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
});
export type LinearCycle = typeof LinearCycle.Type;

/** How a view is shown. Every value is Linear's own; null is Linear's default. */
export const LinearViewPreferences = Schema.Struct({
  layout: NullableString,
  issueGrouping: NullableString,
  issueSubGrouping: NullableString,
  viewOrdering: NullableString,
  viewOrderingDirection: NullableString,
  /** `all`, `day`, `week`, `month`, `none`…: a display rule, which no issue filter applies. */
  showCompletedIssues: NullableString,
  showSubIssues: Schema.NullOr(Schema.Boolean),
  showEmptyGroups: Schema.NullOr(Schema.Boolean),
  showTriageIssues: Schema.NullOr(Schema.Boolean),
});
export type LinearViewPreferences = typeof LinearViewPreferences.Type;

/**
 * A saved Linear view. `filterData` is an `IssueFilter` as JSON; a view of a team (`teamId`)
 * also keeps only that team's issues, which `filterData` does not say. The viewer's own
 * preferences win over the workspace's, which win over the view's values.
 */
export const LinearCustomView = Schema.Struct({
  id: LinearId,
  name: Schema.String,
  description: NullableString,
  icon: NullableString,
  color: NullableString,
  /** `Issue` or `Project`: what the view lists. */
  modelName: Schema.String,
  shared: Schema.Boolean,
  teamId: NullableId,
  ownerId: LinearId,
  filterData: Schema.Json,
  projectFilterData: Schema.NullOr(Schema.Json),
  values: Schema.NullOr(LinearViewPreferences),
  userPreferences: Schema.NullOr(LinearViewPreferences),
  organizationPreferences: Schema.NullOr(LinearViewPreferences),
  updatedAt: IsoDateTime,
});
export type LinearCustomView = typeof LinearCustomView.Type;

/** One entry of the viewer's sidebar. A folder is a favorite the others name as `parentId`. */
export const LinearFavorite = Schema.Struct({
  id: LinearId,
  type: Schema.String,
  sortOrder: Schema.Number,
  parentId: NullableId,
  folderName: NullableString,
  customViewId: NullableId,
  projectId: NullableId,
  cycleId: NullableId,
  /** A built-in view, as `myIssues` or `triage`, with its team when it is a team's. */
  predefinedViewType: NullableString,
  predefinedViewTeamId: NullableId,
});
export type LinearFavorite = typeof LinearFavorite.Type;

/** The viewer's own display of a built-in view (`myIssues`, `activeIssues`, `backlog`…). */
export const LinearPredefinedViewPreferences = Schema.Struct({
  viewType: Schema.String,
  preferences: LinearViewPreferences,
});
export type LinearPredefinedViewPreferences = typeof LinearPredefinedViewPreferences.Type;

/** Everything in a workspace but its issues. */
export const LinearWorkspace = Schema.Struct({
  organization: LinearOrganization,
  viewerId: LinearId,
  teams: Schema.Array(LinearTeam),
  states: Schema.Array(LinearWorkflowState),
  labels: Schema.Array(LinearLabel),
  users: Schema.Array(LinearUser),
  projectStatuses: Schema.Array(LinearProjectStatus),
  projects: Schema.Array(LinearProject),
  milestones: Schema.Array(LinearProjectMilestone),
  cycles: Schema.Array(LinearCycle),
  views: Schema.Array(LinearCustomView),
  favorites: Schema.Array(LinearFavorite),
  viewPreferences: Schema.Array(LinearPredefinedViewPreferences),
});
export type LinearWorkspace = typeof LinearWorkspace.Type;

/** An issue that is not archived, with every field a list, a board or a view reads. */
export const LinearIssue = Schema.Struct({
  id: LinearId,
  /** As `ENG-12`. */
  identifier: Schema.String,
  number: Schema.Number,
  title: Schema.String,
  url: Schema.String,
  teamId: LinearId,
  stateId: LinearId,
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority: Schema.Number,
  assigneeId: NullableId,
  creatorId: NullableId,
  labelIds: Schema.Array(LinearId),
  projectId: NullableId,
  projectMilestoneId: NullableId,
  cycleId: NullableId,
  parentId: NullableId,
  estimate: Schema.NullOr(Schema.Number),
  dueDate: TimelessDate,
  /** The manual order of lists and boards. */
  sortOrder: Schema.Number,
  /** The manual order within a priority. */
  prioritySortOrder: Schema.Number,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  canceledAt: Schema.NullOr(IsoDateTime),
  /** The copy's own account follows the issue. False in a copy saved before it was read. */
  subscribed: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
});
export type LinearIssue = typeof LinearIssue.Type;

/**
 * Why the copy could not be read or refreshed, or a write failed. `invalid` is a write the server
 * refused before sending anything to Linear. `retryAt` is when Linear's quota resets.
 */
const LinearSyncFailureFields = {
  reason: Schema.Literals([
    "not-connected",
    "unauthenticated",
    "rate-limited",
    "failed",
    "storage",
    "invalid",
  ]),
  detail: TrimmedNonEmptyString,
  retryAt: Schema.optional(Schema.Number),
};

export const LinearSyncStatus = Schema.Struct({
  /** When the copy last matched Linear; null before the first read. */
  syncedAt: Schema.NullOr(IsoDateTime),
  /** Why the last refresh failed; the copy is then older than Linear. */
  failure: Schema.NullOr(Schema.Struct(LinearSyncFailureFields)),
});
export type LinearSyncStatus = typeof LinearSyncStatus.Type;

/**
 * The copy first, then each change. `upserted` and `removed` apply to it in order, and applying
 * one twice changes nothing; a later `snapshot` replaces everything. `status` follows the
 * snapshot and every change in sync health.
 */
export const LinearWorkspaceEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("snapshot"),
    workspace: LinearWorkspace,
    issues: Schema.Array(LinearIssue),
  }),
  /** Teams, statuses, labels, projects, views or favorites changed. */
  Schema.Struct({ type: Schema.Literal("workspace"), workspace: LinearWorkspace }),
  Schema.Struct({ type: Schema.Literal("upserted"), issues: Schema.Array(LinearIssue) }),
  /** Archived, deleted, or out of the credential's reach. */
  Schema.Struct({ type: Schema.Literal("removed"), issueIds: Schema.Array(LinearId) }),
  Schema.Struct({ type: Schema.Literal("status"), status: LinearSyncStatus }),
]);
export type LinearWorkspaceEvent = typeof LinearWorkspaceEvent.Type;

/** Which connected Linear account to read; absent for the first. */
export const LinearWorkspaceSubscribeInput = Schema.Struct({
  accountId: Schema.optional(IssueTrackerAccountId),
});
export type LinearWorkspaceSubscribeInput = typeof LinearWorkspaceSubscribeInput.Type;

/** A saved view of one connected Linear account. */
export const LinearViewIssuesInput = Schema.Struct({
  accountId: Schema.optional(IssueTrackerAccountId),
  /** Linear's ids are UUIDs; the bound keeps a stray value out of the server's cache. */
  viewId: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
});
export type LinearViewIssuesInput = typeof LinearViewIssuesInput.Type;

/** The issues Linear lists in a view, archived ones aside. */
export const LinearViewIssues = Schema.Struct({ issueIds: Schema.Array(LinearId) });
export type LinearViewIssues = typeof LinearViewIssues.Type;

/** The most links one lookup names. */
export const LINEAR_LOOKUP_LIMIT = 100;

/** An issue or a project as its `linear.app` address names it. */
export const LinearReference = Schema.Struct({
  /** The first path segment of the address: the workspace's `urlKey`. */
  workspace: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  type: Schema.Literals(["issue", "project"]),
  /** An issue's `ENG-12`, or the id that ends a project's address. */
  key: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
});
export type LinearReference = typeof LinearReference.Type;

export const LinearLookupInput = Schema.Struct({
  references: Schema.NonEmptyArray(LinearReference).check(Schema.isMaxLength(LINEAR_LOOKUP_LIMIT)),
});
export type LinearLookupInput = typeof LinearLookupInput.Type;

/** What a link to an issue or a project shows of it. */
export const LinearReferenceSummary = Schema.Struct({
  title: Schema.String,
  /** The issue's status, or the project's. `type` is Linear's own. */
  status: Schema.NullOr(
    Schema.Struct({ name: Schema.String, type: Schema.String, color: Schema.String }),
  ),
  /** The issue's assignee, or the project's lead. */
  person: NullableString,
  /** The issue's project; null for a project. */
  project: NullableString,
});
export type LinearReferenceSummary = typeof LinearReferenceSummary.Type;

export const LinearLookupResult = Schema.Struct({
  /** Whether the server holds a key for any Linear account. */
  connected: Schema.Boolean,
  /** One per reference, in order; null for one the server's copies do not hold. */
  entries: Schema.Array(Schema.NullOr(LinearReferenceSummary)),
});
export type LinearLookupResult = typeof LinearLookupResult.Type;

/** The longest text an issue search takes. */
export const LINEAR_SEARCH_QUERY_MAX_LENGTH = 256;

export const LinearIssueSearchInput = Schema.Struct({
  /** An issue's number, its `ENG-12`, or words of its title. Empty for the latest issues. */
  query: Schema.String.check(Schema.isMaxLength(LINEAR_SEARCH_QUERY_MAX_LENGTH)),
  limit: PositiveInt.check(Schema.isLessThanOrEqualTo(50)),
  /** Answers only once the first copies being read are there, or were refused. */
  waitForCopies: Schema.optional(Schema.Boolean),
});
export type LinearIssueSearchInput = typeof LinearIssueSearchInput.Type;

export const LinearIssueMatch = Schema.Struct({
  /** As `ENG-12`. */
  identifier: Schema.String,
  title: Schema.String,
  url: Schema.String,
  status: LinearReferenceSummary.fields.status,
});
export type LinearIssueMatch = typeof LinearIssueMatch.Type;

export const LinearIssueSearchResult = Schema.Struct({
  /** Whether the server holds a copy to search. */
  hasCopy: Schema.Boolean,
  /** Whether a first copy is being read from Linear: its issues are not in this answer. */
  isReading: Schema.Boolean,
  /** The best first. */
  issues: Schema.Array(LinearIssueMatch),
});
export type LinearIssueSearchResult = typeof LinearIssueSearchResult.Type;

/**
 * What one write changes on each issue it names; an absent field stays as it is. A status of
 * another team stands for the issue team's status of the same name, else of the same type. A
 * milestone also sets its project; another project clears the milestone.
 */
export const LinearIssueChange = Schema.Struct({
  stateId: Schema.optional(LinearId),
  assigneeId: Schema.optional(NullableId),
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))),
  projectId: Schema.optional(NullableId),
  projectMilestoneId: Schema.optional(NullableId),
  /** A label of another team than the issue's is left out for that issue. */
  addedLabelIds: Schema.optional(Schema.Array(LinearId)),
  removedLabelIds: Schema.optional(Schema.Array(LinearId)),
  /** The issue's place in the manual order of lists and boards. */
  sortOrder: Schema.optional(Schema.Finite),
});
export type LinearIssueChange = typeof LinearIssueChange.Type;

/** The most issues one write changes. */
export const LINEAR_UPDATE_ISSUES_LIMIT = 500;

/** One change to one issue or to several at once, on one connected Linear account. */
export const LinearUpdateIssuesInput = Schema.Struct({
  accountId: Schema.optional(IssueTrackerAccountId),
  issueIds: Schema.NonEmptyArray(LinearId).check(Schema.isMaxLength(LINEAR_UPDATE_ISSUES_LIMIT)),
  change: LinearIssueChange,
});
export type LinearUpdateIssuesInput = typeof LinearUpdateIssuesInput.Type;

/** A connected Linear account. `organization` is null until the server first reaches it. */
export const LinearWorkspaceAccount = Schema.Struct({
  accountId: Schema.optional(IssueTrackerAccountId),
  organization: Schema.NullOr(LinearOrganization),
  syncedAt: Schema.NullOr(IsoDateTime),
});
export type LinearWorkspaceAccount = typeof LinearWorkspaceAccount.Type;

export const LinearWorkspaceList = Schema.Struct({
  workspaces: Schema.Array(LinearWorkspaceAccount),
});
export type LinearWorkspaceList = typeof LinearWorkspaceList.Type;

export class LinearWorkspaceError extends Schema.TaggedError<LinearWorkspaceError>()(
  "LinearWorkspaceError",
  LinearSyncFailureFields,
) {
  override get message(): string {
    return `The Linear workspace could not be read: ${this.detail}`;
  }
}
