import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { BotId } from "./bots.ts";

/**
 * Issues kept by this server, numbered per project. They sit next to the source-control and
 * Linear/Jira trackers in `issue.ts`, which read issues from elsewhere.
 */
export const YunooIssueStatus = Schema.Literals([
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "done",
  "canceled",
]);
export type YunooIssueStatus = typeof YunooIssueStatus.Type;

export const YunooIssuePriority = Schema.Literals(["none", "urgent", "high", "medium", "low"]);
export type YunooIssuePriority = typeof YunooIssuePriority.Type;

/** The owner of this server, or one of its bots. */
export const YunooIssueActor = Schema.Union([
  Schema.Struct({ type: Schema.Literal("owner") }),
  Schema.Struct({ type: Schema.Literal("bot"), botId: BotId }),
]);
export type YunooIssueActor = typeof YunooIssueActor.Type;

export const YunooIssueId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("YunooIssueId"),
);
export type YunooIssueId = typeof YunooIssueId.Type;

/** The prefix of a project's issue identifiers, as `YUN` in `YUN-12`. */
export const YunooIssueProjectKey = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9]{0,9}$/),
).pipe(Schema.brand("YunooIssueProjectKey"));
export type YunooIssueProjectKey = typeof YunooIssueProjectKey.Type;

const Title = TrimmedNonEmptyString.check(Schema.isMaxLength(300));
const Markdown = Schema.String.check(Schema.isMaxLength(100_000));
const Label = TrimmedNonEmptyString.check(Schema.isMaxLength(64));
const Labels = Schema.Array(Label).check(Schema.isMaxLength(50));
const PullRequestUrl = TrimmedNonEmptyString.check(Schema.isMaxLength(2048));
const PullRequestUrlInput = PullRequestUrl.check(Schema.isPattern(/^https?:\/\/\S+$/i));

export const YunooIssue = Schema.Struct({
  id: YunooIssueId,
  projectId: ProjectId,
  number: PositiveInt,
  /** The project's key and the number, as `YUN-12`; it follows the key when the key changes. */
  identifier: Schema.String,
  title: Title,
  description: Markdown,
  status: YunooIssueStatus,
  priority: YunooIssuePriority,
  assignee: Schema.NullOr(YunooIssueActor),
  labels: Labels,
  createdBy: YunooIssueActor,
  pullRequestUrl: Schema.NullOr(PullRequestUrl),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type YunooIssue = typeof YunooIssue.Type;

export const YunooIssueComment = Schema.Struct({
  id: Schema.String,
  author: YunooIssueActor,
  body: Markdown,
  createdAt: IsoDateTime,
});
export type YunooIssueComment = typeof YunooIssueComment.Type;

export const YunooIssueChange = Schema.Union([
  Schema.Struct({
    field: Schema.Literal("status"),
    from: YunooIssueStatus,
    to: YunooIssueStatus,
  }),
  Schema.Struct({
    field: Schema.Literal("priority"),
    from: YunooIssuePriority,
    to: YunooIssuePriority,
  }),
  Schema.Struct({
    field: Schema.Literal("assignee"),
    from: Schema.NullOr(YunooIssueActor),
    to: Schema.NullOr(YunooIssueActor),
  }),
  Schema.Struct({
    field: Schema.Literal("pullRequestUrl"),
    from: Schema.NullOr(PullRequestUrl),
    to: Schema.NullOr(PullRequestUrl),
  }),
  /** The assigned bot's task on the issue started, or stopped when the bot was unassigned. */
  Schema.Struct({
    field: Schema.Literal("task"),
    state: Schema.Literals(["started", "stopped"]),
    threadId: ThreadId,
  }),
]);
export type YunooIssueChange = typeof YunooIssueChange.Type;

export const YunooIssueActivity = Schema.Struct({
  id: Schema.String,
  actor: YunooIssueActor,
  change: YunooIssueChange,
  createdAt: IsoDateTime,
});
export type YunooIssueActivity = typeof YunooIssueActivity.Type;

export const YunooIssueDetail = Schema.Struct({
  issue: YunooIssue,
  /** Oldest first, as are the activity entries. */
  comments: Schema.Array(YunooIssueComment),
  activity: Schema.Array(YunooIssueActivity),
});
export type YunooIssueDetail = typeof YunooIssueDetail.Type;

/** Each filter left out matches every issue; `assignee: null` matches unassigned issues. */
export const YunooIssueListInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
  status: Schema.optionalKey(Schema.Array(YunooIssueStatus)),
  priority: Schema.optionalKey(Schema.Array(YunooIssuePriority)),
  assignee: Schema.optionalKey(Schema.NullOr(YunooIssueActor)),
  /** An issue matches when it has at least one of the labels listed. */
  labels: Schema.optionalKey(Labels),
});
export type YunooIssueListInput = typeof YunooIssueListInput.Type;

export const YunooIssueList = Schema.Struct({ issues: Schema.Array(YunooIssue) });
export type YunooIssueList = typeof YunooIssueList.Type;

/** Every `id` input also takes the issue's identifier, as `YUN-12`. */
export const YunooIssueGetInput = Schema.Struct({ id: YunooIssueId });
export type YunooIssueGetInput = typeof YunooIssueGetInput.Type;

export const YunooIssueCreateInput = Schema.Struct({
  projectId: ProjectId,
  title: Title,
  description: Schema.optionalKey(Markdown),
  status: Schema.optionalKey(YunooIssueStatus),
  priority: Schema.optionalKey(YunooIssuePriority),
  assignee: Schema.optionalKey(Schema.NullOr(YunooIssueActor)),
  labels: Schema.optionalKey(Labels),
  pullRequestUrl: Schema.optionalKey(Schema.NullOr(PullRequestUrlInput)),
});
export type YunooIssueCreateInput = typeof YunooIssueCreateInput.Type;

/** Only the fields given change. */
export const YunooIssueUpdateInput = Schema.Struct({
  id: YunooIssueId,
  title: Schema.optionalKey(Title),
  description: Schema.optionalKey(Markdown),
  status: Schema.optionalKey(YunooIssueStatus),
  priority: Schema.optionalKey(YunooIssuePriority),
  assignee: Schema.optionalKey(Schema.NullOr(YunooIssueActor)),
  labels: Schema.optionalKey(Labels),
  pullRequestUrl: Schema.optionalKey(Schema.NullOr(PullRequestUrlInput)),
});
export type YunooIssueUpdateInput = typeof YunooIssueUpdateInput.Type;

export const YunooIssueCommentInput = Schema.Struct({
  id: YunooIssueId,
  body: TrimmedNonEmptyString.check(Schema.isMaxLength(100_000)),
});
export type YunooIssueCommentInput = typeof YunooIssueCommentInput.Type;

export const YunooIssueSetProjectKeyInput = Schema.Struct({
  projectId: ProjectId,
  key: YunooIssueProjectKey,
});
export type YunooIssueSetProjectKeyInput = typeof YunooIssueSetProjectKeyInput.Type;

/** `bots` stands for every bot at once; the filter then keeps working when bots come and go. */
export const YunooIssueAssigneeFilter = Schema.Union([
  YunooIssueActor,
  Schema.Struct({ type: Schema.Literal("bots") }),
]);
export type YunooIssueAssigneeFilter = typeof YunooIssueAssigneeFilter.Type;

/** An issue stays when it matches one value of every facet that lists any. */
export const YunooIssueFilters = Schema.Struct({
  status: Schema.Array(YunooIssueStatus),
  priority: Schema.Array(YunooIssuePriority),
  assignee: Schema.Array(YunooIssueAssigneeFilter),
  createdBy: Schema.Array(YunooIssueActor),
  labels: Labels,
  projectIds: Schema.Array(ProjectId),
});
export type YunooIssueFilters = typeof YunooIssueFilters.Type;

export const YunooIssueDisplay = Schema.Literals(["list", "board"]);
export type YunooIssueDisplay = typeof YunooIssueDisplay.Type;

/** A named set of filters and a display, kept by the server next to the default views. */
export const YunooIssueView = Schema.Struct({
  id: Schema.String,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  filters: YunooIssueFilters,
  display: YunooIssueDisplay,
  createdAt: IsoDateTime,
});
export type YunooIssueView = typeof YunooIssueView.Type;

export const YunooIssueViewSaveInput = Schema.Struct({
  name: YunooIssueView.fields.name,
  filters: YunooIssueFilters,
  display: YunooIssueDisplay,
});
export type YunooIssueViewSaveInput = typeof YunooIssueViewSaveInput.Type;

export const YunooIssueViewDeleteInput = Schema.Struct({ id: Schema.String });
export type YunooIssueViewDeleteInput = typeof YunooIssueViewDeleteInput.Type;

/** The owner's answer to the plan an assigned bot posted on the issue. */
export const YunooIssuePlanDecisionInput = Schema.Union([
  Schema.Struct({ id: YunooIssueId, decision: Schema.Literal("approve") }),
  Schema.Struct({
    id: YunooIssueId,
    decision: Schema.Literal("request-changes"),
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(20_000)),
  }),
]);
export type YunooIssuePlanDecisionInput = typeof YunooIssuePlanDecisionInput.Type;

/** A deleted issue is canceled, not removed, so issue changes are only ever upserts. */
export const YunooIssueEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), issues: Schema.Array(YunooIssue) }),
  Schema.Struct({ type: Schema.Literal("upserted"), issue: YunooIssue }),
  /** Every saved view, oldest first; sent after the snapshot and whenever a view is saved or deleted. */
  Schema.Struct({ type: Schema.Literal("views"), views: Schema.Array(YunooIssueView) }),
]);
export type YunooIssueEvent = typeof YunooIssueEvent.Type;

export class YunooIssueError extends Schema.TaggedError<YunooIssueError>()("YunooIssueError", {
  reason: Schema.Literals(["not-found", "refused", "storage"]),
  message: Schema.String,
}) {}
