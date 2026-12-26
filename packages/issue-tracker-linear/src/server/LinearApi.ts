/**
 * Linear's GraphQL API, signed with the API key saved in Settings. The operations live in
 * `LinearApi.graphql` and their client is generated (`vp run generate`). A rate-limit refusal
 * arrives as HTTP 429 or as a `RATELIMITED` GraphQL error on a 400; both map to `rate-limited`.
 */
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  GraphQLClient,
  GraphQLClientError,
  GraphQLMiddleware,
  GraphQLProtocol,
} from "effect/graphql";
import { HttpClient } from "effect/http";
import * as Headers from "effect/http/Headers";
import type {
  LinearCustomView,
  LinearIssue as LinearWorkspaceIssue,
  LinearPredefinedViewPreferences,
  LinearViewPreferences,
  LinearWorkspace,
} from "@yunoo/contracts";
import { LINEAR_KIND } from "../shared/issueUrl.ts";
import { IssueTrackerError } from "@yunoo/source-control-core/server/IssueTracker";
import * as IssueTrackerHost from "@yunoo/source-control-core/server/IssueTrackerHost";
import { withServiceClock } from "@yunoo/source-control-core/server/serviceClock";

import type {
  CommentCreateInput,
  IssueCreateInput,
  IssueFilter,
  IssueUpdateInput,
} from "../../schema/linear.graphql.ts";
import {
  LinearApiGraphQLGroup,
  type Attachment,
  type IssueHistory,
  type LinearComment,
  type LinearIssue,
  type LinearPageInfo,
  type LinearReaction,
  type LinearWorkspaceIssue as LinearWorkspaceIssueNode,
  type LinearTeamLabel,
  type LinearUser,
  type YunooIssue,
  type YunooTeam,
  type Template,
} from "./LinearApi.graphql.ts";

export type { IssueFilter } from "../../schema/linear.graphql.ts";
export type {
  LinearComment,
  LinearIssue,
  LinearReaction,
  LinearUser,
} from "./LinearApi.graphql.ts";
export type { LinearWorkflowState } from "./LinearApi.graphql.ts";
export type LinearAttachment = Attachment;
export type LinearHistoryEntry = IssueHistory;

export const KIND = LINEAR_KIND;
const DEFAULT_API_URL = "https://api.linear.app/graphql";

const LinearApiConfig = Config.all({
  apiUrl: Config.String("YUNOO_LINEAR_API_URL").pipe(Config.withDefault(DEFAULT_API_URL)),
});

const LinearTemplateData = Schema.Struct({
  title: Schema.optional(Schema.NullOr(Schema.String)),
  description: Schema.optional(Schema.Unknown),
  descriptionData: Schema.optional(Schema.Unknown),
  labelIds: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
  assigneeId: Schema.optional(Schema.NullOr(Schema.String)),
});
type LinearTemplateData = typeof LinearTemplateData.Type;
const decodeTemplateData = Schema.decodeUnknownOption(
  Schema.Union([Schema.fromJsonString(LinearTemplateData), LinearTemplateData]),
);

/** A template with its data read: Linear sends it as a JSON string, and has sent an object. */
export interface LinearTemplate extends Omit<Template, "templateData"> {
  readonly templateData: LinearTemplateData;
}

type LinearTeamDetail = YunooTeam.Result["teams"]["nodes"][number];
type LinearIssueDetail = Omit<NonNullable<YunooIssue.Result["issue"]>, "allLabels">;

/** The team with the workspace-wide labels that any of its issues may also carry. */
export interface LinearTeamScope {
  readonly team: Omit<LinearTeamDetail, "templates"> & {
    readonly templates: { readonly nodes: ReadonlyArray<LinearTemplate> };
  };
  readonly workspaceLabels: ReadonlyArray<LinearTeamLabel>;
  /** Linear had more than one page of something; a missing label or member may still exist. */
  readonly truncated: boolean;
  /** Linear had more than one page of labels. */
  readonly labelsTruncated: boolean;
}

/** Issues read per request; a page of 100 with every field costs well under Linear's limit. */
const WORKSPACE_ISSUE_PAGE = 100;

/** Every issue Linear has, or the ones changed since an instant, archived ones among them. */
interface LinearIssueChanges {
  readonly issues: ReadonlyArray<LinearWorkspaceIssue>;
  /** Archived or deleted since `updatedSince`; always empty for a full read. */
  readonly archivedIds: ReadonlyArray<string>;
  /** The newest `updatedAt` read, archived issues included; null when none came back. */
  readonly newest: string | null;
}

export class LinearApi extends Context.Service<
  LinearApi,
  {
    /** Who a credential is, and the teams it reaches. Takes the token so it can vet a new one. */
    readonly viewer: (token?: string) => Effect.Effect<
      {
        readonly viewer: LinearUser;
        /** The workspace's URL key, the first path segment of its issue links. */
        readonly workspace: string;
        readonly teams: ReadonlyArray<{
          readonly id: string;
          readonly key: string;
          readonly name: string;
        }>;
      },
      IssueTrackerError
    >;
    readonly listIssues: (input: {
      readonly filter: IssueFilter;
      readonly first: number;
      readonly after?: string | undefined;
      readonly orderBy: "updatedAt" | "createdAt";
    }) => Effect.Effect<
      {
        readonly nodes: ReadonlyArray<LinearIssue>;
        readonly nextCursor: string | null;
        readonly clockAhead?: number;
      },
      IssueTrackerError
    >;
    /** Null when Linear has no issue by that identifier, or the credential cannot see it. */
    readonly getIssue: (
      identifier: string,
      comments: number,
    ) => Effect.Effect<LinearIssueDetail | null, IssueTrackerError>;
    readonly getComments: (input: {
      readonly identifier: string;
      readonly first: number;
      readonly after: string;
    }) => Effect.Effect<
      { readonly nodes: ReadonlyArray<LinearComment>; readonly nextCursor: string | null },
      IssueTrackerError
    >;
    readonly getTeam: (key: string) => Effect.Effect<LinearTeamScope | null, IssueTrackerError>;
    readonly createIssue: (
      input: IssueCreateInput,
    ) => Effect.Effect<{ readonly identifier: string; readonly url: string }, IssueTrackerError>;
    readonly updateIssue: (
      identifier: string,
      input: IssueUpdateInput,
    ) => Effect.Effect<void, IssueTrackerError>;
    /** One change to at most 50 issues, by id; Linear's answer as the workspace copy keeps it. */
    readonly updateIssues: (
      ids: ReadonlyArray<string>,
      input: IssueUpdateInput,
    ) => Effect.Effect<ReadonlyArray<LinearWorkspaceIssue>, IssueTrackerError>;
    readonly createComment: (input: CommentCreateInput) => Effect.Effect<void, IssueTrackerError>;
    readonly createReaction: (input: {
      readonly issueId?: string | undefined;
      readonly commentId?: string | undefined;
      readonly emoji: string;
    }) => Effect.Effect<void, IssueTrackerError>;
    readonly deleteReaction: (id: string) => Effect.Effect<void, IssueTrackerError>;
    /**
     * Everything in the workspace but its issues, page by page, with which issues the viewer
     * follows. `issueCount` is how many issues Linear counts in its teams, archived ones aside.
     */
    readonly readWorkspace: Effect.Effect<
      {
        readonly workspace: LinearWorkspace;
        readonly issueCount: number;
        /** The live issues the key's own user follows; null when Linear did not say. */
        readonly subscribedIssueIds: ReadonlyArray<string> | null;
      },
      IssueTrackerError
    >;
    /** The issues Linear lists in a saved view, for a filter the client cannot run itself. */
    readonly readViewIssueIds: (
      viewId: string,
    ) => Effect.Effect<ReadonlyArray<string>, IssueTrackerError>;
    /** Every live issue when `updatedSince` is null, else the ones changed from it onward. */
    readonly readIssues: (input: {
      readonly updatedSince: string | null;
    }) => Effect.Effect<LinearIssueChanges, IssueTrackerError>;
    /** Reactions on an issue (by identifier) or a comment (by id), to find the viewer's own. */
    readonly listReactions: (input: {
      readonly issueId?: string | undefined;
      readonly commentId?: string | undefined;
    }) => Effect.Effect<
      {
        /** The issue the reactions hang off: the one asked for, or the comment's own. */
        readonly issueId: string | null;
        readonly reactions: ReadonlyArray<LinearReaction>;
      },
      IssueTrackerError
    >;
  }
>()("@yunoo/issue-tracker-linear/server/LinearApi") {}

/** The API key a call is sent with: the stored one, or a new one being vetted. */
class LinearToken extends Context.Service<LinearToken, string>()(
  "@yunoo/issue-tracker-linear/server/LinearApi/LinearToken",
) {}

class LinearAuth extends GraphQLMiddleware.Service<LinearAuth, { requires: LinearToken }>()(
  "@yunoo/issue-tracker-linear/server/LinearApi/LinearAuth",
) {}

const LinearGroup = LinearApiGraphQLGroup.middleware(LinearAuth);

const fail = (
  operation: string,
  reason: IssueTrackerError["reason"],
  detail: string,
  extra: {
    readonly retryAt?: number;
    readonly refusal?: string | undefined;
    readonly cause?: unknown;
  } = {},
) =>
  new IssueTrackerError({
    tracker: KIND,
    operation,
    reason,
    detail,
    ...(extra.retryAt === undefined ? {} : { retryAt: extra.retryAt }),
    ...(extra.refusal === undefined ? {} : { refusal: extra.refusal }),
    ...(extra.cause === undefined ? {} : { cause: extra.cause }),
  });

const hasCode = (errors: ReadonlyArray<GraphQLClientError.GraphQLError>, code: string) =>
  errors.some((error) => error.extensions?.["code"] === code);

/**
 * What Linear said of an input it turned down, the one failure it documents as a mutation that was
 * not made. An answer with data, or with any other error beside it, may have written.
 * https://linear.app/developers/sdk-errors
 */
const refusalOf = (reason: GraphQLClientError.ResponseError): string | undefined => {
  const [first] = reason.errors;
  const wrote =
    typeof reason.data === "object" &&
    reason.data !== null &&
    Object.values(reason.data).some((value) => value !== null);
  if (
    wrote ||
    (reason.status ?? 200) >= 500 ||
    !reason.errors.every((error) => error.extensions?.["type"] === "invalid input")
  ) {
    return undefined;
  }
  const said = first.extensions?.["userPresentableMessage"];
  return (typeof said === "string" ? said.trim() : "") || first.message.trim() || undefined;
};

/** Linear answers an unknown identifier with this error alone and no data, not with null. */
const saysIssueIsMissing = ({ reason }: GraphQLClientError.GraphQLClientError) =>
  reason._tag === "ResponseError" &&
  (reason.status ?? 200) < 500 &&
  reason.errors.every((error) => error.message.trim() === "Entity not found: Issue");

/** Linear's reset headers are UTC epoch milliseconds, not the seconds-from-now of `Retry-After`. */
function resetAtFromHeader(value: string | undefined, now: number): number | undefined {
  const resetAt = /^\d+$/u.test(value?.trim() ?? "") ? Number(value) : Number.NaN;
  return Number.isSafeInteger(resetAt) && resetAt > now ? resetAt : undefined;
}

/** Linear's answer as the tracker's error. Linear writes its messages for people. */
const toTrackerError = (
  operation: string,
  error: GraphQLClientError.GraphQLClientError,
  now: number,
): IssueTrackerError => {
  const reason = error.reason;
  if (reason._tag !== "ResponseError" && reason._tag !== "TransportError") {
    return fail(operation, "failed", "Linear returned an unexpected body.", { cause: error });
  }
  const errors = reason._tag === "ResponseError" ? reason.errors : [];
  const headers = reason.headers ?? Headers.empty;
  if (reason.status === 429 || hasCode(errors, "RATELIMITED")) {
    const retryAt = resetAtFromHeader(
      headers["x-ratelimit-requests-reset"] ?? headers["x-ratelimit-complexity-reset"],
      now,
    );
    return fail(
      operation,
      "rate-limited",
      "Linear's rate limit was reached.",
      retryAt === undefined ? {} : { retryAt },
    );
  }
  if (reason.status === 401 || reason.status === 403 || hasCode(errors, "AUTHENTICATION_ERROR")) {
    return fail(operation, "unauthenticated", "Linear rejected the API key.");
  }
  if (reason._tag === "ResponseError") {
    return fail(operation, "failed", errors[0]?.message.trim() || "Linear refused the request.", {
      refusal: refusalOf(reason),
    });
  }
  return reason.status === undefined
    ? fail(operation, "failed", "Linear could not be reached.", { cause: error })
    : fail(operation, "failed", `Linear returned HTTP ${reason.status} with an unexpected body.`);
};

const nextCursor = (pageInfo: {
  readonly hasNextPage: boolean;
  readonly endCursor: string | null;
}) => (pageInfo.hasNextPage ? pageInfo.endCursor : null);

/** Reads every page of one list, one request per page. */
const paginate = Effect.fnUntraced(function* <N>(
  page: (
    after: string | null,
  ) => Effect.Effect<
    { readonly nodes: ReadonlyArray<N>; readonly pageInfo: LinearPageInfo },
    IssueTrackerError
  >,
) {
  const all: Array<N> = [];
  let after: string | null = null;
  do {
    const result = yield* page(after);
    all.push(...result.nodes);
    after = nextCursor(result.pageInfo);
  } while (after !== null);
  return all;
});

const idOf = (node: { readonly id: string } | null) => node?.id ?? null;

const toWorkspaceIssue = ({
  archivedAt: _archivedAt,
  team,
  state,
  assignee,
  creator,
  project,
  projectMilestone,
  cycle,
  parent,
  subscribers,
  ...issue
}: LinearWorkspaceIssueNode): LinearWorkspaceIssue => ({
  ...issue,
  teamId: team.id,
  stateId: state.id,
  assigneeId: idOf(assignee),
  creatorId: idOf(creator),
  projectId: idOf(project),
  projectMilestoneId: idOf(projectMilestone),
  cycleId: idOf(cycle),
  parentId: idOf(parent),
  subscribed: subscribers.nodes.length > 0,
});

/** The built-in views whose display the viewer may have changed, read by alias in one request. */
const PREDEFINED_VIEW_TYPES = [
  "myIssues",
  "myIssuesCreatedByMe",
  "myIssuesSubscribedTo",
  "activeIssues",
  "backlog",
  "allIssues",
  "triage",
] as const;

export const make = Effect.gen(function* () {
  // Only a default-carrying string: nothing in the environment can make it fail.
  const config = yield* LinearApiConfig.pipe(Effect.orDie);
  const { client: httpClient, clockAhead } = withServiceClock(yield* HttpClient.HttpClient);
  const host = yield* IssueTrackerHost.IssueTrackerHost;

  const client = yield* GraphQLClient.make(LinearGroup).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(
          LinearAuth,
          GraphQLMiddleware.mapRequest((request) =>
            Effect.gen(function* () {
              const token = yield* LinearToken;
              // A personal API key goes in as-is; `Bearer` is for OAuth tokens, which this is not.
              return { ...request, headers: Headers.set(request.headers, "authorization", token) };
            }),
          ),
        ),
        GraphQLProtocol.layerHttp({ url: config.apiUrl }).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, httpClient)),
        ),
      ),
    ),
  );

  const storedToken = (operation: string) =>
    host.credentials.get(KIND).pipe(
      Effect.flatMap(
        Effect.fromOption(() =>
          fail(operation, "unauthenticated", "Linear is not connected on this server."),
        ),
      ),
      Effect.map((credential) => credential.token),
    );

  const call = Effect.fn("LinearApi.call")(function* <A>(
    operation: string,
    run: (
      linear: typeof client,
    ) => Effect.Effect<A, GraphQLClientError.GraphQLClientError, LinearToken>,
    token?: string,
  ): Effect.fn.Return<A, IssueTrackerError> {
    yield* Effect.annotateCurrentSpan({ "linear.operation": operation });
    const key = token ?? (yield* storedToken(operation));
    return yield* run(client).pipe(
      Effect.catch((error) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Effect.fail(toTrackerError(operation, error, now)),
        ),
      ),
      Effect.provideService(LinearToken, key),
    );
  });

  const applied = (operation: string, result: { readonly success: boolean }) =>
    result.success
      ? Effect.void
      : Effect.fail(fail(operation, "failed", "Linear did not apply the change."));

  const viewer: LinearApi["Service"]["viewer"] = (token) =>
    call("viewer", (linear) => linear.YunooViewer(), token).pipe(
      Effect.map((data) => ({
        viewer: data.viewer,
        workspace: data.organization.urlKey,
        teams: data.teams.nodes,
      })),
    );

  const listIssues: LinearApi["Service"]["listIssues"] = (input) =>
    call("listIssues", (linear) =>
      linear.YunooIssues({
        first: input.first,
        after: input.after ?? null,
        filter: input.filter,
        orderBy: input.orderBy,
      }),
    ).pipe(
      Effect.map((data) => ({
        nodes: data.issues.nodes,
        nextCursor: nextCursor(data.issues.pageInfo),
        ...clockAhead(),
      })),
    );

  const getIssue: LinearApi["Service"]["getIssue"] = (identifier, comments) =>
    call("getIssue", (linear) =>
      linear.YunooIssue({ id: identifier, comments }).pipe(
        // Label edits replace the whole set, so the detail carries every label, not the first 50.
        Effect.map(({ issue: { allLabels, ...issue } }) => ({ ...issue, labels: allLabels })),
        Effect.catchIf(saysIssueIsMissing, () => Effect.succeed(null)),
      ),
    );

  const getComments: LinearApi["Service"]["getComments"] = (input) =>
    call("getComments", (linear) =>
      linear.YunooComments({ id: input.identifier, first: input.first, after: input.after }),
    ).pipe(
      Effect.flatMap((data) =>
        data.issue === null
          ? Effect.fail(fail("getComments", "not-found", "This issue no longer exists."))
          : Effect.succeed({
              nodes: data.issue.comments.nodes,
              nextCursor: nextCursor(data.issue.comments.pageInfo),
            }),
      ),
    );

  const getTeam: LinearApi["Service"]["getTeam"] = (key) =>
    call("getTeam", (linear) => linear.YunooTeam({ key })).pipe(
      Effect.map((data) => {
        const team = data.teams.nodes[0];
        if (team === undefined) return null;
        return {
          team: {
            ...team,
            templates: {
              nodes: team.templates.nodes.map((template) => ({
                ...template,
                templateData: Option.getOrElse(
                  decodeTemplateData(template.templateData),
                  (): LinearTemplateData => ({}),
                ),
              })),
            },
          },
          workspaceLabels: data.issueLabels.nodes,
          truncated:
            team.states.pageInfo.hasNextPage ||
            team.labels.pageInfo.hasNextPage ||
            team.members.pageInfo.hasNextPage ||
            data.issueLabels.pageInfo.hasNextPage,
          labelsTruncated:
            team.labels.pageInfo.hasNextPage || data.issueLabels.pageInfo.hasNextPage,
        };
      }),
    );

  const createIssue: LinearApi["Service"]["createIssue"] = (input) =>
    call("createIssue", (linear) => linear.YunooIssueCreate({ input })).pipe(
      Effect.flatMap(({ issueCreate }) =>
        issueCreate.success && issueCreate.issue !== null
          ? Effect.succeed(issueCreate.issue)
          : Effect.fail(fail("createIssue", "failed", "Linear did not create the issue.")),
      ),
    );

  const updateIssue: LinearApi["Service"]["updateIssue"] = (identifier, input) =>
    call("updateIssue", (linear) => linear.YunooIssueUpdate({ id: identifier, input })).pipe(
      Effect.flatMap(({ issueUpdate }) => applied("updateIssue", issueUpdate)),
    );

  const updateIssues: LinearApi["Service"]["updateIssues"] = (ids, input) =>
    call("updateIssues", (linear) => linear.YunooIssueBatchUpdate({ ids, input })).pipe(
      Effect.flatMap(({ issueBatchUpdate }) =>
        issueBatchUpdate.success
          ? Effect.succeed(issueBatchUpdate.issues.map(toWorkspaceIssue))
          : Effect.fail(fail("updateIssues", "failed", "Linear did not apply the change.")),
      ),
    );

  const createComment: LinearApi["Service"]["createComment"] = (input) =>
    call("createComment", (linear) => linear.YunooCommentCreate({ input })).pipe(
      Effect.flatMap(({ commentCreate }) => applied("createComment", commentCreate)),
    );

  const createReaction: LinearApi["Service"]["createReaction"] = (input) =>
    call("createReaction", (linear) =>
      linear.YunooReactionCreate({
        input:
          input.commentId === undefined
            ? { issueId: input.issueId ?? null, emoji: input.emoji }
            : { commentId: input.commentId, emoji: input.emoji },
      }),
    ).pipe(Effect.flatMap(({ reactionCreate }) => applied("createReaction", reactionCreate)));

  const deleteReaction: LinearApi["Service"]["deleteReaction"] = (id) =>
    call("deleteReaction", (linear) => linear.YunooReactionDelete({ id })).pipe(
      Effect.flatMap(({ reactionDelete }) => applied("deleteReaction", reactionDelete)),
    );

  const listReactions: LinearApi["Service"]["listReactions"] = (input) =>
    input.commentId === undefined
      ? call("listReactions", (linear) =>
          linear.YunooIssueReactions({ id: input.issueId ?? "" }),
        ).pipe(
          Effect.map((data) => ({
            issueId: input.issueId ?? null,
            reactions: data.issue.reactions,
          })),
        )
      : call("listReactions", (linear) =>
          linear.YunooCommentReactions({ id: input.commentId ?? "" }),
        ).pipe(
          Effect.map((data) => ({
            issueId: data.comment.issue?.id ?? null,
            reactions: data.comment.reactions,
          })),
        );

  const readWorkspace: LinearApi["Service"]["readWorkspace"] = Effect.gen(function* () {
    const read = <N>(
      operation: string,
      run: (
        linear: typeof client,
        after: string | null,
      ) => Effect.Effect<
        { readonly nodes: ReadonlyArray<N>; readonly pageInfo: LinearPageInfo },
        GraphQLClientError.GraphQLClientError,
        LinearToken
      >,
    ) => paginate((after) => call(operation, (linear) => run(linear, after)));
    const [
      organization,
      teams,
      states,
      labels,
      users,
      statuses,
      projects,
      milestones,
      cycles,
      views,
      favorites,
      subscribed,
    ] = yield* Effect.all(
      [
        call("readWorkspace", (linear) => linear.YunooWorkspaceOrganization()),
        read("readTeams", (linear, after) =>
          linear.YunooWorkspaceTeams({ after }).pipe(Effect.map((data) => data.teams)),
        ),
        read("readStates", (linear, after) =>
          linear.YunooWorkspaceStates({ after }).pipe(Effect.map((data) => data.workflowStates)),
        ),
        read("readLabels", (linear, after) =>
          linear.YunooWorkspaceLabels({ after }).pipe(Effect.map((data) => data.issueLabels)),
        ),
        read("readUsers", (linear, after) =>
          linear.YunooWorkspaceUsers({ after }).pipe(Effect.map((data) => data.users)),
        ),
        read("readProjectStatuses", (linear, after) =>
          linear
            .YunooWorkspaceProjectStatuses({ after })
            .pipe(Effect.map((data) => data.projectStatuses)),
        ),
        read("readProjects", (linear, after) =>
          linear.YunooWorkspaceProjects({ after }).pipe(Effect.map((data) => data.projects)),
        ),
        read("readMilestones", (linear, after) =>
          linear
            .YunooWorkspaceMilestones({ after })
            .pipe(Effect.map((data) => data.projectMilestones)),
        ),
        read("readCycles", (linear, after) =>
          linear.YunooWorkspaceCycles({ after }).pipe(Effect.map((data) => data.cycles)),
        ),
        read("readViews", (linear, after) =>
          linear.YunooWorkspaceViews({ after }).pipe(Effect.map((data) => data.customViews)),
        ),
        read("readFavorites", (linear, after) =>
          linear.YunooWorkspaceFavorites({ after }).pipe(Effect.map((data) => data.favorites)),
        ),
        // Only `subscribed` hangs on it: a refusal leaves that as it was, not the whole read.
        read("readSubscribedIssues", (linear, after) =>
          linear.YunooWorkspaceSubscribedIssues({ after }).pipe(Effect.map((data) => data.issues)),
        ).pipe(
          Effect.catch((error) =>
            Effect.as(
              Effect.logWarning("Linear did not list the issues the viewer follows", {
                reason: error.reason,
                detail: error.detail,
              }),
              null,
            ),
          ),
        ),
      ],
      // A few at a time: a first read stays quick without bursting against the hourly quota.
      { concurrency: 4 },
    );
    const viewPreferences = PREDEFINED_VIEW_TYPES.flatMap(
      (viewType): ReadonlyArray<LinearPredefinedViewPreferences> => {
        const preferences: LinearViewPreferences | undefined = organization[viewType]?.preferences;
        return preferences === undefined ? [] : [{ viewType, preferences }];
      },
    );
    const workspace: LinearWorkspace = {
      organization: organization.organization,
      viewerId: organization.viewer.id,
      teams: teams.map(({ issueCount: _issueCount, ...team }) => team),
      states: states.map(({ team, ...state }) => ({ ...state, teamId: team.id })),
      labels: labels.map(({ team, parent, ...label }) => ({
        ...label,
        teamId: idOf(team),
        parentId: idOf(parent),
      })),
      users,
      projectStatuses: statuses,
      projects: projects.map(({ status, lead, teams: projectTeams, ...project }) => ({
        ...project,
        statusId: status.id,
        leadId: idOf(lead),
        teamIds: projectTeams.nodes.map((team) => team.id),
      })),
      milestones: milestones.map(({ project, ...milestone }) => ({
        ...milestone,
        projectId: project.id,
      })),
      cycles: cycles.map(({ team, ...cycle }) => ({ ...cycle, teamId: team.id })),
      views: views.map(
        ({
          team,
          owner,
          viewPreferencesValues,
          userViewPreferences,
          organizationViewPreferences,
          ...view
        }): LinearCustomView => ({
          ...view,
          teamId: idOf(team),
          ownerId: owner.id,
          values: viewPreferencesValues,
          userPreferences: userViewPreferences?.preferences ?? null,
          organizationPreferences: organizationViewPreferences?.preferences ?? null,
        }),
      ),
      favorites: favorites.map(
        ({ parent, customView, project, cycle, predefinedViewTeam, ...favorite }) => ({
          ...favorite,
          parentId: idOf(parent),
          customViewId: idOf(customView),
          projectId: idOf(project),
          cycleId: idOf(cycle),
          predefinedViewTeamId: idOf(predefinedViewTeam),
        }),
      ),
      viewPreferences,
    };
    return {
      workspace,
      issueCount: teams.reduce((sum, team) => sum + team.issueCount, 0),
      subscribedIssueIds: subscribed === null ? null : subscribed.map((issue) => issue.id),
    };
  }).pipe(Effect.withSpan("LinearApi.readWorkspace"));

  const readViewIssueIds: LinearApi["Service"]["readViewIssueIds"] = (viewId) =>
    paginate((after) =>
      call("readViewIssues", (linear) =>
        linear
          .YunooWorkspaceViewIssues({ id: viewId, after })
          .pipe(Effect.map((data) => data.customView.issues)),
      ),
    ).pipe(
      Effect.map((nodes) => nodes.map((node) => node.id)),
      Effect.withSpan("LinearApi.readViewIssueIds"),
    );

  const readIssues: LinearApi["Service"]["readIssues"] = Effect.fn("LinearApi.readIssues")(
    function* (input) {
      const since = input.updatedSince;
      const nodes = yield* paginate((after) =>
        call("readIssues", (linear) =>
          linear.YunooWorkspaceIssues({
            first: WORKSPACE_ISSUE_PAGE,
            after,
            // From the instant itself: an issue changed in the same millisecond is read again.
            filter: since === null ? null : { updatedAt: { gte: since } },
            // A change list must see what was archived or trashed since; a full read must not.
            includeArchived: since !== null,
          }),
        ).pipe(Effect.map((data) => data.issues)),
      );
      return {
        issues: nodes.filter((node) => node.archivedAt === null).map(toWorkspaceIssue),
        archivedIds: nodes.filter((node) => node.archivedAt !== null).map((node) => node.id),
        // Linear writes every instant in one ISO form, so the largest string is the newest.
        newest: nodes.reduce<string | null>(
          (latest, node) => (latest === null || node.updatedAt > latest ? node.updatedAt : latest),
          null,
        ),
      };
    },
  );

  return LinearApi.of({
    viewer,
    listIssues,
    getIssue,
    getComments,
    getTeam,
    createIssue,
    updateIssue,
    updateIssues,
    createComment,
    createReaction,
    deleteReaction,
    listReactions,
    readWorkspace,
    readIssues,
    readViewIssueIds,
  });
});

export const layer = Layer.effect(LinearApi, make);
