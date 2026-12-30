// Issues and pull requests for workflows: the same trackers and hosts the app's own Issues and
// Pull requests pages read, through the project's credentials. A step names a project the way
// an agent step does, by id or by folder.
import {
  IssueDetail,
  IssueListEntry,
  type IssueCreateResult,
  type IssueError,
  type IssueListCursors,
  type IssueListProjectError,
  type IssueListResult,
  type IssueListState,
  IssueOperationError,
  type IssuePriority,
  IssueRef,
  IssueUnavailableError,
  type PullRequestAction,
  type PullRequestComment,
  type PullRequestDetail,
  type PullRequestListCursors,
  PullRequestListEntry,
  type PullRequestListSort,
  type PullRequestListState,
  type PullRequestMergeMethod,
  type PullRequestRef,
  PullRequestUnavailableError,
  PositiveInt,
  ProjectId,
  TrimmedNonEmptyString,
  WorkflowReferenceKind,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as IssueService from "../issue/IssueService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import {
  normalizeThreadPullRequestKey,
  threadPullRequestsOf,
} from "../sourceControl/threadPullRequests.ts";
import { issueReference, noteReference, pullRequestReference } from "./runReferences.ts";
import { isProjectPath } from "./WorkflowAgents.ts";
import type { ReferenceInput } from "./WorkflowStore.ts";

/** Why a tracker or a host could not be read, as a person would put it. */
export const ForgeTrouble = Schema.Literals([
  "disconnected",
  /** The tool it is read through is not installed on this machine. */
  "missingTool",
  "unavailable",
  "waiting",
]);
export type ForgeTrouble = typeof ForgeTrouble.Type;

export class WorkflowForgeError extends Schema.TaggedError<WorkflowForgeError>()(
  "WorkflowForgeError",
  {
    reason: Schema.String,
    cause: Schema.optional(Schema.Defect()),
    /** Set where a listing said why it could not read: the service, its account and the project. */
    trouble: Schema.optional(ForgeTrouble),
    service: Schema.optional(Schema.String),
    account: Schema.optional(Schema.String),
    project: Schema.optional(Schema.String),
    /**
     * Something there waits for the owner, an account to connect or a tool to install, even when
     * `trouble` tells of another service.
     */
    isLost: Schema.optional(Schema.Boolean),
    /** Set where nothing of a project can be read until the owner acts: what that is, by name. */
    unread: Schema.optional(Schema.Array(Schema.String)),
  },
) {
  override get message(): string {
    return this.reason;
  }
}

/** What an issue trigger gives its run, and what `issues.list` returns rows of. */
export const Issue = IssueListEntry;
export type Issue = typeof Issue.Type;
/** What a pull request trigger gives its run, and what `pullRequests.list` returns rows of. */
export const PullRequest = PullRequestListEntry;
export type PullRequest = typeof PullRequest.Type;
export { IssueDetail };

/** An issue by its web address, or as a trigger or a listing gave it. */
export type IssueAddress =
  | { readonly project: string; readonly url: string }
  | Pick<Issue, "projectId" | "tracker" | "host" | "scope" | "key">;
/** A pull request by its web address, or as a trigger or a listing gave it. */
export type PullRequestAddress =
  | { readonly project: string; readonly url: string }
  | Pick<PullRequest, "projectId" | "host" | "repository" | "number">;

/** Where a pull request stands, as a wait on it gives it. */
export const PullRequestStanding = Schema.Struct({
  state: Schema.Literals(["open", "closed", "merged"]),
  /** `none` when the host lists no checks for it. */
  checks: Schema.Literals(["passing", "failing", "pending", "none"]),
  mergeability: Schema.Literals(["mergeable", "conflicting", "unknown"]),
  url: Schema.String,
});
export type PullRequestStanding = typeof PullRequestStanding.Type;
export type PullRequestUntil = "checks" | "merged" | "closed";
/** What a wait on a pull request keeps for the engine to look at. */
export interface PullRequestWatch {
  readonly kind: "pullRequest";
  readonly until: PullRequestUntil;
  readonly pullRequest:
    | { readonly project: string; readonly url: string }
    | {
        readonly projectId: string;
        readonly host: string;
        readonly repository: string;
        readonly number: number;
      };
}

// Checks take a moment to be listed after a push, so "none" only counts once it has stayed none.
const NO_CHECKS_AFTER_MS = 2 * 60_000;

/** Required checks decide when the host marks any as required; otherwise all of them do. */
export const standingOf = (
  detail: Pick<PullRequestDetail, "state" | "checks" | "mergeability" | "url">,
): PullRequestStanding => {
  const listed = detail.checks.filter((check) => check.placeholder !== true);
  const counted = listed.some((check) => check.required === true)
    ? listed.filter((check) => check.required === true)
    : listed;
  const failing = counted.some(
    (check) =>
      check.status === "failure" ||
      check.status === "cancelled" ||
      // Nothing moves it but a person, so a run waiting for it would wait for good.
      check.status === "action-required",
  );
  const pending = counted.some((check) => check.status === "pending");
  return {
    state: detail.state,
    // Pending first: the wait is for none of them still running, even once one has failed.
    checks: counted.length === 0 ? "none" : pending ? "pending" : failing ? "failing" : "passing",
    mergeability: detail.mergeability,
    url: detail.url,
  };
};

/** Whether a wait `until` this is over, the host having listed no checks for `withoutChecksMs`. */
export const isSettled = (
  until: PullRequestUntil,
  standing: PullRequestStanding,
  withoutChecksMs: number,
): boolean => {
  if (standing.state !== "open") return true;
  if (until !== "checks") return false;
  if (standing.checks === "none") return withoutChecksMs >= NO_CHECKS_AFTER_MS;
  return standing.checks !== "pending";
};

export interface IssueQuery {
  readonly project: string;
  /** Defaults to open. */
  readonly state?: IssueListState | undefined;
  /** Label names an issue must carry, every one of them. */
  readonly labels?: ReadonlyArray<string> | undefined;
  /** Free text the tracker matches itself. */
  readonly query?: string | undefined;
  readonly assignee?: string | undefined;
  /** A workflow state by name, where the tracker filters on it; others list every state. */
  readonly stateName?: string | undefined;
  readonly sort?: "updated" | "created" | undefined;
  readonly limit?: number | undefined;
}
export interface PullRequestQuery {
  readonly project: string;
  /** Defaults to open. */
  readonly state?: PullRequestListState | undefined;
  readonly query?: string | undefined;
  readonly limit?: number | undefined;
  /** Newest updated first by default; `created` reads one page, where the host can. */
  readonly sort?: PullRequestListSort | undefined;
}

/** One team or repository a listing reads, with what this page has of it. */
export interface ForgeSource<Item> {
  /** The same on every page and at every read: its host and its scope or repository. */
  readonly key: string;
  /** What the history calls it: its tracker, or the repository of pull requests. */
  readonly name: string;
  /** "unconnected": no account, no tool, or not found, so waiting for it changes nothing. */
  readonly state: "read" | "down" | "unconnected";
  /** With "unconnected": its service was not found or refused what it was asked. */
  readonly isMissing?: true;
  /** With "down": its service answered, and asks to wait. */
  readonly asksToWait?: true;
  readonly entries: ReadonlyArray<Item>;
  /** Where it carries on, to give back as `cursors`. */
  readonly cursors?: Readonly<Record<string, string>>;
  /** How far its service's clock is ahead of this computer's, in milliseconds, where it says. */
  readonly clockAhead?: number;
}

/** One slice of a listing, and where the next one starts; no `cursors` when there is none. */
export interface PullRequestPage {
  readonly entries: ReadonlyArray<PullRequest>;
  readonly cursors: PullRequestListCursors | undefined;
}

type PullRequestSeen = Parameters<typeof pullRequestReference>[1];
/** A pull request as a run's reference, under the key every way of naming it shares. */
export const pullRequestReferenceOf = (
  ref: Pick<PullRequestRef, "projectId" | "host" | "repository" | "number">,
  seen?: PullRequestSeen,
) =>
  pullRequestReference(
    {
      projectId: ref.projectId,
      ...normalizeThreadPullRequestKey({
        host: ref.host ?? "",
        repository: ref.repository,
        number: ref.number,
        ...(seen?.url === undefined ? {} : { url: seen.url }),
      }),
    },
    seen,
  );

/** The pull requests linked to a thread from `sinceMillis` on, as references of its step. */
export const linkedPullRequestReferences = (
  thread: Parameters<typeof threadPullRequestsOf>[0] & { readonly projectId: ProjectId },
  sinceMillis: number | undefined,
) =>
  threadPullRequestsOf(thread)
    .filter(
      (link) =>
        link.source !== "stack-dismissed" &&
        (sinceMillis === undefined || Date.parse(link.linkedAt) >= sinceMillis),
    )
    .map((link) =>
      pullRequestReferenceOf(
        {
          projectId: thread.projectId,
          host: link.host,
          repository: link.repository,
          number: link.number,
        },
        link.snapshot === null
          ? { url: link.url }
          : { url: link.url, title: link.snapshot.title, state: link.snapshot.state },
      ),
    );

/**
 * What `subject` and `runs({ subject })` take: an issue or a pull request as a trigger or a
 * listing gave it, `{ threadId }`, or a web address.
 */
export type SubjectInput =
  | string
  | (Pick<Issue, "projectId" | "tracker" | "host" | "scope" | "key"> & {
      readonly title?: string;
      readonly url?: string;
    })
  | (Pick<PullRequest, "projectId" | "host" | "repository" | "number"> & {
      readonly title?: string;
      readonly url?: string;
    })
  | { readonly threadId: string };

const SUBJECT_EXAMPLE =
  "an issue or pull request a trigger or listing gave, { threadId }, or a web address";

const decodeSubjectIssue = Schema.decodeUnknownOption(
  Schema.Struct({ ...IssueRef.fields, host: TrimmedNonEmptyString }),
);
const decodeSubjectPullRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    projectId: ProjectId,
    host: TrimmedNonEmptyString,
    repository: TrimmedNonEmptyString,
    number: PositiveInt,
  }),
);

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/**
 * A subject as the reference it is kept and found by. Throws for anything else: a workflow file
 * is not type-checked, and a subject that names nothing would be a run no one can find.
 */
export const subjectReference = (what: string, subject: SubjectInput) => {
  if (typeof subject === "string") {
    if (!URL.canParse(subject) || !/^https?:$/.test(new URL(subject).protocol)) {
      throw new Error(`${what} takes ${SUBJECT_EXAMPLE}; "${subject}" is not a web address.`);
    }
    return {
      kind: WorkflowReferenceKind.url,
      key: subject,
      address: { url: subject },
      title: "",
      url: subject,
    } satisfies ReferenceInput;
  }
  if (typeof subject !== "object" || subject === null || Array.isArray(subject)) {
    throw new Error(`${what} takes ${SUBJECT_EXAMPLE}.`);
  }
  const seen = {
    ...("title" in subject && nonEmpty(subject.title) ? { title: subject.title } : {}),
    ...("url" in subject && nonEmpty(subject.url) ? { url: subject.url } : {}),
  };
  // Decoded, not trusted: an item's own view finds its runs by project and host, so a subject
  // kept without either would be a run that view never lists.
  if ("repository" in subject && "number" in subject) {
    const pullRequest = Option.getOrUndefined(decodeSubjectPullRequest(subject));
    if (pullRequest === undefined) {
      throw new Error(
        `${what} takes ${SUBJECT_EXAMPLE}; a pull request needs its projectId, host, repository and number.`,
      );
    }
    return pullRequestReferenceOf(pullRequest, seen);
  }
  if ("tracker" in subject && "key" in subject) {
    const issue = Option.getOrUndefined(decodeSubjectIssue(subject));
    if (issue === undefined) {
      throw new Error(
        `${what} takes ${SUBJECT_EXAMPLE}; an issue needs its projectId, tracker, host, scope and key.`,
      );
    }
    return { ...issueReference(issue), ...seen } satisfies ReferenceInput;
  }
  if ("threadId" in subject && nonEmpty(subject.threadId)) {
    return {
      kind: WorkflowReferenceKind.thread,
      key: subject.threadId,
      address: { threadId: subject.threadId },
      title: "",
    } satisfies ReferenceInput;
  }
  throw new Error(`${what} takes ${SUBJECT_EXAMPLE}.`);
};

/**
 * Told of each issue or pull request a workflow makes, where something keeps them: automations
 * do, so nothing a workflow made starts one.
 */
export class WorkflowCreations extends Context.Service<
  WorkflowCreations,
  { readonly made: (url: string) => Effect.Effect<void> }
>()("yunoo/workflows/WorkflowForge/WorkflowCreations") {}

/** Says what a workflow made, when something keeps it. */
export const madeBy = (creations: Option.Option<WorkflowCreations["Service"]>, url: string) =>
  Option.isSome(creations) ? creations.value.made(url) : Effect.void;

/** How long one project's services may take before the editor opens without them. */
const SERVICES_WITHIN = "2 seconds";

export class WorkflowForge extends Context.Service<
  WorkflowForge,
  {
    readonly issues: {
      readonly list: (query: IssueQuery) => Effect.Effect<ReadonlyArray<Issue>, WorkflowForgeError>;
      /**
       * One slice of a listing, each source apart: every one on a first page, then those asked for.
       * A first page fails when no source was read.
       */
      readonly sourcePage: (
        query: IssueQuery & { readonly cursors?: IssueListCursors | undefined },
      ) => Effect.Effect<ReadonlyArray<ForgeSource<Issue>>, WorkflowForgeError>;
      /** Whether the project's tracker lists its issues newest created first. */
      readonly listsByCreation: (project: string) => Effect.Effect<boolean, WorkflowForgeError>;
      /**
       * The names of the workflow states a listing can narrow to, where the tracker has them;
       * null where it only knows open and closed. Fails where it has them but gave none.
       */
      readonly stateNames: (
        project: string,
      ) => Effect.Effect<ReadonlyArray<string> | null, WorkflowForgeError>;
      /** The project's labels; null when the tracker gave only some of them, or none. */
      readonly labelNames: (
        project: string,
      ) => Effect.Effect<ReadonlyArray<string> | null, WorkflowForgeError>;
      /**
       * The services a project's issues and pull requests are on, by kind (`linear`, `github`),
       * read from its settings without a request; null where it has none.
       */
      readonly servicesOf: (
        project: string,
      ) => Effect.Effect<
        { readonly issues: string | null; readonly pullRequests: string | null },
        WorkflowForgeError
      >;
      /** The services of every project that has one, by project. */
      readonly allServices: Effect.Effect<
        Readonly<
          Record<string, { readonly issues: string | null; readonly pullRequests: string | null }>
        >,
        WorkflowForgeError
      >;
      /** `anew` asks the tracker itself, never the copy the server holds for a moment. */
      readonly read: (
        issue: IssueAddress,
        options?: { readonly anew?: boolean },
      ) => Effect.Effect<IssueDetail, WorkflowForgeError>;
      /** Whether the issue at an address is in the project's own team or repository. */
      readonly owns: (issue: {
        readonly project: string;
        readonly url: string;
      }) => Effect.Effect<boolean, WorkflowForgeError>;
      readonly comment: (
        issue: IssueAddress,
        body: string,
      ) => Effect.Effect<void, WorkflowForgeError>;
      readonly setState: (
        issue: IssueAddress,
        state: string,
      ) => Effect.Effect<void, WorkflowForgeError>;
      /** Rewrites what is given: every label, every assignee, or the priority. */
      readonly update: (
        issue: IssueAddress,
        change: {
          readonly labels?: ReadonlyArray<string> | undefined;
          readonly assignees?: ReadonlyArray<string> | undefined;
          readonly priority?: IssuePriority | undefined;
        },
      ) => Effect.Effect<void, WorkflowForgeError>;
      readonly create: (input: {
        readonly project: string;
        readonly title: string;
        readonly body?: string | undefined;
        readonly labels?: ReadonlyArray<string> | undefined;
        readonly assignees?: ReadonlyArray<string> | undefined;
      }) => Effect.Effect<IssueCreateResult, WorkflowForgeError>;
    };
    readonly pullRequests: {
      readonly list: (
        query: PullRequestQuery,
      ) => Effect.Effect<ReadonlyArray<PullRequest>, WorkflowForgeError>;
      readonly listPage: (
        query: PullRequestQuery & { readonly cursors?: PullRequestListCursors | undefined },
      ) => Effect.Effect<PullRequestPage, WorkflowForgeError>;
      /** As `issues.sourcePage`; asked by creation, each repository gives one page alone. */
      readonly sourcePage: (
        query: PullRequestQuery,
      ) => Effect.Effect<ReadonlyArray<ForgeSource<PullRequest>>, WorkflowForgeError>;
      /** The project's hosts that cannot list pull requests newest created first. */
      readonly notListingByCreation: (
        project: string,
      ) => Effect.Effect<ReadonlyArray<string>, WorkflowForgeError>;
      /** `anew` asks the host itself, never the copy the server holds for a moment. */
      readonly read: (
        pullRequest: PullRequestAddress,
        options?: { readonly anew?: boolean },
      ) => Effect.Effect<PullRequestDetail, WorkflowForgeError>;
      /** Whether the pull request at an address is in one of the project's repositories. */
      readonly owns: (pullRequest: {
        readonly project: string;
        readonly url: string;
      }) => Effect.Effect<boolean, WorkflowForgeError>;
      readonly comment: (
        pullRequest: PullRequestAddress,
        body: string,
      ) => Effect.Effect<void, WorkflowForgeError>;
      /** Its conversation, with the signed-in account to tell its own comments apart. */
      readonly comments: (pullRequest: PullRequestAddress) => Effect.Effect<
        {
          readonly comments: ReadonlyArray<PullRequestComment>;
          readonly viewer: string | undefined;
          /** The host, by kind: `github`. */
          readonly service?: string;
          /** The pull request's address, as its host writes it. */
          readonly url?: string;
          /** Some of it was left out. */
          readonly truncated?: boolean;
        },
        WorkflowForgeError
      >;
      /** Adds the labels, keeping the others. */
      readonly label: (
        pullRequest: PullRequestAddress,
        labels: ReadonlyArray<string>,
      ) => Effect.Effect<void, WorkflowForgeError>;
      readonly act: (
        pullRequest: PullRequestAddress,
        action: PullRequestAction,
        options?: {
          readonly mergeMethod?: PullRequestMergeMethod | undefined;
          /** Refuses, merging nothing, once the head is no longer this commit. */
          readonly expectedHeadSha?: string | undefined;
        },
      ) => Effect.Effect<void, WorkflowForgeError>;
    };
  }
>()("yunoo/workflows/WorkflowForge") {}

const isPullRequestUnavailable = Schema.is(PullRequestUnavailableError);
const isIssueUnavailable = Schema.is(IssueUnavailableError);
const isIssueOperation = Schema.is(IssueOperationError);

/**
 * A call that failed. A host or tracker that is not signed in, or whose tool is missing, says so
 * with its service, so the person is told in their language rather than in the server's words.
 */
const forgeFailure = (said: string, cause: WorkflowForgeError["cause"]) => {
  const reason = isPullRequestUnavailable(cause) || isIssueUnavailable(cause) ? cause.reason : null;
  const trouble =
    reason === "cli-missing" || reason === "tool-missing"
      ? "missingTool"
      : reason === "cli-unauthenticated" || reason === "unauthenticated"
        ? "disconnected"
        : undefined;
  const service = isPullRequestUnavailable(cause)
    ? cause.provider
    : isIssueUnavailable(cause)
      ? cause.tracker
      : undefined;
  return new WorkflowForgeError({
    reason: said,
    cause,
    ...(trouble === undefined ? {} : { trouble }),
    ...(trouble === undefined || service === undefined ? {} : { service }),
  });
};

/**
 * The error to tell of a listing nothing answered: a tracker that is down, before an account to
 * connect, before a tool to install. They come in no order, and a repository's own issues can lack
 * their tool while the tracker its project uses is the one that is down.
 */
const toTell = (errors: IssueListResult["errors"]) => {
  const rank = ({ reason }: IssueListProjectError) =>
    reason === "missing-tool" ? 2 : reason === "unauthenticated" ? 1 : 0;
  return errors.toSorted((left, right) => rank(left) - rank(right))[0];
};

/** Whether a reason lasts until the owner connects an account or installs a tool. */
const isLostFor = ({ reason }: { readonly reason?: string | undefined }) =>
  reason === "unauthenticated" || reason === "forbidden" || reason === "missing-tool";
/** What the reason a source was not read says of it. */
const unread = (reason: string | undefined): Pick<ForgeSource<never>, "state" | "isMissing"> =>
  reason === "unauthenticated" || reason === "missing-tool"
    ? { state: "unconnected" }
    : reason === "not-found" || reason === "invalid"
      ? { state: "unconnected", isMissing: true }
      : { state: "down" };
const asksToWait = (reason: string | undefined) =>
  reason === "rate-limited" ? { asksToWait: true as const } : {};
const sourceKey = (host: string, scope: string) => `${host} ${scope}`.toLowerCase();

const missing = (what: string) => () =>
  Effect.fail(
    new WorkflowForgeError({
      reason: `${what} are not available to workflows on this server.`,
    }),
  );
/** For an engine with no trackers behind it: every call says so. */
export const unavailable = WorkflowForge.of({
  issues: {
    list: missing("Issues"),
    sourcePage: missing("Issues"),
    listsByCreation: missing("Issues"),
    stateNames: missing("Issues"),
    labelNames: missing("Issues"),
    servicesOf: missing("Issues"),
    allServices: Effect.fail(new WorkflowForgeError({ reason: "No Issues here." })),
    read: missing("Issues"),
    owns: missing("Issues"),
    comment: missing("Issues"),
    setState: missing("Issues"),
    update: missing("Issues"),
    create: missing("Issues"),
  },
  pullRequests: {
    list: missing("Pull requests"),
    listPage: missing("Pull requests"),
    sourcePage: missing("Pull requests"),
    notListingByCreation: missing("Pull requests"),
    read: missing("Pull requests"),
    owns: missing("Pull requests"),
    comment: missing("Pull requests"),
    comments: missing("Pull requests"),
    label: missing("Pull requests"),
    act: missing("Pull requests"),
  },
});

const heldBack = () =>
  Effect.fail(new WorkflowForgeError({ reason: "A try writes nothing, so this was not sent." }));

/**
 * `forge` to read with: whatever writes is refused before a request is made. Each method is named,
 * so one added later is refused here until it is said to only read.
 */
export const readingOnly = ({ issues, pullRequests }: WorkflowForge["Service"]) =>
  WorkflowForge.of({
    issues: {
      list: issues.list,
      sourcePage: issues.sourcePage,
      listsByCreation: issues.listsByCreation,
      stateNames: issues.stateNames,
      labelNames: issues.labelNames,
      servicesOf: issues.servicesOf,
      allServices: issues.allServices,
      read: issues.read,
      owns: issues.owns,
      comment: heldBack,
      setState: heldBack,
      update: heldBack,
      create: heldBack,
    },
    pullRequests: {
      list: pullRequests.list,
      listPage: pullRequests.listPage,
      sourcePage: pullRequests.sourcePage,
      notListingByCreation: pullRequests.notListingByCreation,
      read: pullRequests.read,
      owns: pullRequests.owns,
      comments: pullRequests.comments,
      comment: heldBack,
      label: heldBack,
      act: heldBack,
    },
  });

/**
 * `forge`, reading only what is of the project it is asked for in. A project's account can see other
 * teams' issues, and whoever chooses the address is not always who may read them. What was moved
 * keeps its old address, so where it was found is checked too, and the refusal does not tell it. In
 * a project whose tracker no project is linked to, every issue the account sees is its own.
 */
export const readingOwn = ({ issues, pullRequests }: WorkflowForge["Service"]) => {
  const notOwn = (reason: string) => Effect.fail(new WorkflowForgeError({ reason }));
  const otherIssue = notOwn("This issue is not in the project's own team or repository.");
  const otherPullRequest = notOwn("This pull request is not in a repository of the project.");
  /** Whether what was read is still the project's. An error's own words could tell where it went. */
  const isStill = (
    owns: typeof issues.owns,
    asked: { readonly project: string; readonly url: string },
    found: { readonly url: string },
  ) =>
    found.url === asked.url
      ? Effect.succeed(true)
      : owns({ project: asked.project, url: found.url }).pipe(
          Effect.catch(({ cause }) => {
            const isOperation = isIssueOperation(cause);
            if (isOperation && cause.reason === "not-found") return Effect.succeed(false);
            const said = "Could not check that this is still in the project";
            const { trouble, service } = forgeFailure(said, cause);
            return Effect.fail(
              new WorkflowForgeError({
                reason: said,
                trouble:
                  trouble ??
                  (isOperation && cause.reason === "rate-limited" ? "waiting" : "unavailable"),
                ...(service === undefined ? {} : { service }),
              }),
            );
          }),
        );
  return WorkflowForge.of({
    issues: {
      ...issues,
      read: Effect.fn("WorkflowForge.readingOwn.issue")(function* (issue, options) {
        if (!("project" in issue) || !(yield* issues.owns(issue))) return yield* otherIssue;
        const found = yield* issues.read(issue, options);
        return (yield* isStill(issues.owns, issue, found)) ? found : yield* otherIssue;
      }),
    },
    pullRequests: {
      ...pullRequests,
      // Its read refuses an address that is not in the project's repositories.
      read: Effect.fn("WorkflowForge.readingOwn.pullRequest")(function* (pullRequest, options) {
        if (!("project" in pullRequest)) return yield* otherPullRequest;
        const found = yield* pullRequests.read(pullRequest, options);
        return (yield* isStill(pullRequests.owns, pullRequest, found))
          ? found
          : yield* otherPullRequest;
      }),
    },
  });
};

const readProjectId = Schema.decodeOption(ProjectId);

export const layer = Layer.effect(
  WorkflowForge,
  Effect.gen(function* () {
    const issues = yield* IssueService.IssueService;
    const pullRequests = yield* PullRequestService.PullRequestService;
    const projects = yield* ProjectService.ProjectService;
    // Where a project's shell does not know its repository yet; absent in tests.
    const repositoryIdentities = yield* Effect.serviceOption(
      RepositoryIdentityResolver.RepositoryIdentityResolver,
    );
    const creations = yield* Effect.serviceOption(WorkflowCreations);

    const projectIdOf = Effect.fn("WorkflowForge.projectIdOf")(function* (project: string) {
      if (!isProjectPath(project)) {
        // A draft keeps a project that is still to choose: it is asked for, and not there.
        const id = readProjectId(project);
        return Option.isSome(id)
          ? id.value
          : yield* new WorkflowForgeError({ reason: "No project is chosen." });
      }
      const found = yield* projects
        .getByWorkspaceRoot(project)
        .pipe(Effect.mapError((cause) => forgeFailure("Could not read the project", cause)));
      if (Option.isNone(found)) {
        return yield* new WorkflowForgeError({ reason: `No project is registered at ${project}.` });
      }
      return found.value.id;
    });

    const issueRef = Effect.fn("WorkflowForge.issueRef")(function* (issue: IssueAddress) {
      if (!("project" in issue)) {
        return {
          projectId: issue.projectId,
          tracker: issue.tracker,
          host: issue.host,
          scope: issue.scope,
          key: issue.key,
        } satisfies IssueRef;
      }
      const resolved = yield* issues
        .resolveUrl(issue.url, yield* projectIdOf(issue.project))
        .pipe(
          Effect.mapError(
            (cause) =>
              new WorkflowForgeError({ reason: `Could not find the issue at ${issue.url}`, cause }),
          ),
        );
      return {
        projectId: resolved.projectId,
        tracker: resolved.tracker,
        host: resolved.host,
        scope: resolved.scope,
        key: resolved.key,
      } satisfies IssueRef;
    });

    /** The pull request an address names, and whether its repository is one of the project's. */
    const repositoryOf = Effect.fn("WorkflowForge.repositoryOf")(function* (pullRequest: {
      readonly project: string;
      readonly url: string;
    }) {
      const projectId = yield* projectIdOf(pullRequest.project);
      const parsed = sourceControlDefinitions.parseChangeRequestUrl(pullRequest.url)?.link;
      if (parsed === undefined) return { key: undefined, projectId, isOwn: false };
      const named = normalizeThreadPullRequestKey(parsed);
      // An address comes from text: the project's credentials act only on its own repositories.
      const own = yield* pullRequests
        .ownRepository(projectId, named.host, named.repository)
        .pipe(Effect.mapError((cause) => forgeFailure("Could not read the project", cause)));
      if (own === null) return { key: named, projectId, isOwn: false };
      // One renamed since goes by the name the project knows it by.
      const key = normalizeThreadPullRequestKey({ ...parsed, repository: own });
      return { key, projectId, isOwn: true };
    });

    const pullRequestRef = Effect.fn("WorkflowForge.pullRequestRef")(function* (
      pullRequest: PullRequestAddress,
    ) {
      if (!("project" in pullRequest)) {
        return {
          projectId: pullRequest.projectId,
          host: pullRequest.host,
          repository: pullRequest.repository,
          number: pullRequest.number,
        } satisfies PullRequestRef;
      }
      const { key, projectId, isOwn } = yield* repositoryOf(pullRequest);
      if (key === undefined) {
        return yield* new WorkflowForgeError({
          reason: `${pullRequest.url} is not a pull request address.`,
        });
      }
      if (!isOwn) {
        return yield* new WorkflowForgeError({
          reason: `${pullRequest.url} is not in a repository of the project ${pullRequest.project}.`,
        });
      }
      return {
        projectId,
        host: key.host,
        repository: key.repository,
        number: key.number,
      } satisfies PullRequestRef;
    });

    // An address that is a whole listing row already says what the item is called.
    const seenOf = (address: object) => ({
      ...("title" in address && typeof address.title === "string" ? { title: address.title } : {}),
      ...("url" in address && typeof address.url === "string" ? { url: address.url } : {}),
    });
    const issueTouched = (ref: IssueRef, address: IssueAddress) =>
      noteReference({ ...issueReference(ref), ...seenOf(address) });
    const pullRequestTouched = (ref: PullRequestRef, seen: PullRequestSeen) =>
      noteReference(pullRequestReferenceOf(ref, seen));

    /**
     * `failure` when something was not read and nothing came: other sources may still have answered
     * that they have nothing, which is for the reader to weigh.
     */
    const readPullRequests = Effect.fn("WorkflowForge.pullRequests.read")(function* (
      query: PullRequestQuery & { readonly cursors?: PullRequestListCursors | undefined },
    ) {
      const result = yield* pullRequests
        .list({
          projectId: yield* projectIdOf(query.project),
          state: query.state ?? "open",
          ...(query.query === undefined ? {} : { query: query.query }),
          ...(query.limit === undefined ? {} : { limit: query.limit }),
          ...(query.cursors === undefined ? {} : { cursors: query.cursors }),
          ...(query.sort === undefined ? {} : { sort: query.sort }),
        })
        .pipe(Effect.mapError((cause) => forgeFailure("Could not list pull requests", cause)));
      const problem = result.errors[0];
      let failure: WorkflowForgeError | undefined;
      if (result.entries.length === 0 && problem !== undefined) {
        const provider =
          result.providers.find((each) => each.host === problem.host) ??
          result.providers.find((each) => each.configured === false) ??
          result.providers[0];
        failure = new WorkflowForgeError({
          reason: `Could not list pull requests: ${problem.message}`,
          cause: problem,
          trouble:
            problem.reason === "missing-tool"
              ? "missingTool"
              : problem.reason === "unauthenticated" || problem.reason === "forbidden"
                ? "disconnected"
                : problem.reason === "rate-limited"
                  ? "waiting"
                  : "unavailable",
          ...(provider === undefined ? {} : { service: provider.kind, account: provider.host }),
          project: problem.projectTitle,
          isLost: result.errors.some(isLostFor),
        });
      }
      const sources = (result.repositories ?? []).map(
        ({ host, repository }): ForgeSource<PullRequest> => {
          const key = sourceKey(host, repository);
          const error = result.errors.find(
            (each) =>
              each.host !== undefined &&
              each.repository !== undefined &&
              sourceKey(each.host, each.repository) === key,
          );
          return {
            key,
            name: repository,
            ...(error === undefined ? { state: "read" } : unread(error.reason)),
            ...asksToWait(error?.reason),
            entries: result.entries.filter(
              (entry) => sourceKey(entry.host, entry.repository) === key,
            ),
          };
        },
      );
      const page: PullRequestPage = {
        entries: result.entries,
        cursors: Object.keys(result.nextCursors).length === 0 ? undefined : result.nextCursors,
      };
      return { page, sources, failure, trouble: failure };
    });

    /** As `readPullRequests`. */
    const readIssues = Effect.fn("WorkflowForge.issues.read")(function* (
      query: IssueQuery & { readonly cursors?: IssueListCursors | undefined },
    ) {
      const result = yield* issues
        .list({
          projectId: yield* projectIdOf(query.project),
          state: query.state ?? "open",
          ...(query.labels === undefined ? {} : { labels: [...query.labels] }),
          ...(query.query === undefined ? {} : { query: query.query }),
          ...(query.assignee === undefined ? {} : { assignee: query.assignee }),
          ...(query.stateName === undefined ? {} : { stateName: query.stateName }),
          ...(query.sort === undefined ? {} : { sort: query.sort }),
          ...(query.limit === undefined ? {} : { limit: query.limit }),
          ...(query.cursors === undefined ? {} : { cursors: query.cursors }),
        })
        .pipe(Effect.mapError((cause) => forgeFailure("Could not list issues", cause)));
      // A listing answers with what it could read. It fails only when no tracker answered: a
      // project's Linear team that has none yet is an answer, even while its repository's own
      // GitHub issues cannot be read.
      const problem = toTell(result.errors);
      const answered = result.trackers.some(
        (each) =>
          !result.errors.some(
            (error) => error.tracker === undefined || error.tracker === each.tracker,
          ),
      );
      let trouble: WorkflowForgeError | undefined;
      if (result.entries.length === 0 && problem !== undefined) {
        const service = problem.tracker ?? result.trackers[0]?.tracker;
        trouble = new WorkflowForgeError({
          reason: `Could not list issues: ${problem.message}`,
          cause: problem,
          trouble:
            problem.reason === "missing-tool"
              ? "missingTool"
              : problem.reason === "unauthenticated"
                ? "disconnected"
                : problem.reason === "rate-limited"
                  ? "waiting"
                  : "unavailable",
          ...(service === undefined ? {} : { service }),
          ...(service === undefined
            ? {}
            : {
                account: result.trackers.find((each) => each.tracker === service)?.host ?? service,
              }),
          project: problem.projectTitle,
          isLost: result.errors.some(isLostFor),
        });
      }
      const sources = (result.scopes ?? []).flatMap(
        ({ tracker, host = "", scope, clockAhead }): ReadonlyArray<ForgeSource<Issue>> => {
          const key = sourceKey(host, scope);
          const cursorsOf = (cursors: IssueListCursors | undefined) =>
            Object.entries(cursors ?? {}).filter(([cursor]) =>
              IssueService.isCursorOf(cursor, { host, scope }),
            );
          if (query.cursors !== undefined && cursorsOf(query.cursors).length === 0) return [];
          const error = result.errors.find(
            (each) =>
              each.host !== undefined &&
              each.scope !== undefined &&
              sourceKey(each.host, each.scope) === key,
          );
          const cursors = cursorsOf(result.nextCursors);
          return [
            {
              key,
              name: tracker,
              ...(error === undefined ? { state: "read" } : unread(error.reason)),
              ...asksToWait(error?.reason),
              entries: result.entries.filter((entry) => sourceKey(entry.host, entry.scope) === key),
              ...(cursors.length === 0 ? {} : { cursors: Object.fromEntries(cursors) }),
              ...(clockAhead === undefined ? {} : { clockAhead }),
            },
          ];
        },
      );
      return {
        page: { entries: result.entries },
        sources,
        failure: answered ? undefined : trouble,
        trouble,
      };
    });

    /** The listing alone: with nothing to give, what could not be read fails it. */
    const strictPage = <Page>({
      page,
      failure,
    }: {
      readonly page: Page;
      readonly failure: WorkflowForgeError | undefined;
    }) => (failure === undefined ? Effect.succeed(page) : Effect.fail(failure));
    /**
     * Each source apart: a first page fails when none was read, a later one says which. Where all
     * wait for the owner it fails even if `failure` is not set: a service there that has no issues
     * in Yunoo is counted as one that answered, and gives nothing to read.
     */
    const sourcesOf =
      (cursors: IssueListCursors | undefined) =>
      <Item>({
        sources,
        failure,
        trouble,
      }: {
        readonly sources: ReadonlyArray<ForgeSource<Item>>;
        readonly failure: WorkflowForgeError | undefined;
        readonly trouble: WorkflowForgeError | undefined;
      }) => {
        if (cursors !== undefined || sources.some((source) => source.state === "read")) {
          return Effect.succeed(sources);
        }
        const isUnread =
          sources.length > 0 && sources.every((source) => source.state === "unconnected");
        if (isUnread && trouble !== undefined) {
          const unread = [...new Set(sources.map((source) => source.name))];
          return Effect.fail(new WorkflowForgeError({ ...trouble, unread }));
        }
        return failure === undefined ? Effect.succeed(sources) : Effect.fail(failure);
      };

    const servicesOf = Effect.fn("WorkflowForge.issues.servicesOf")(function* (project: string) {
      const projectId = yield* projectIdOf(project);
      const issuesOn = yield* issues.projectScope(projectId).pipe(
        Effect.map((scope): string | null => scope.tracker),
        Effect.orElseSucceed(() => null),
      );
      const shell = yield* projects
        .getShell(projectId)
        .pipe(Effect.mapError((cause) => forgeFailure("Could not read the project", cause)));
      const known = Option.getOrNull(shell);
      const pullRequestsOn =
        known?.repositoryIdentity?.provider ??
        (known === null || Option.isNone(repositoryIdentities)
          ? null
          : (yield* repositoryIdentities.value.resolve(known.workspaceRoot))?.provider);
      return { issues: issuesOn, pullRequests: pullRequestsOn ?? null };
    });

    return WorkflowForge.of({
      issues: {
        list: (query) =>
          readIssues(query).pipe(
            Effect.flatMap(strictPage),
            Effect.map((page) => page.entries),
          ),
        sourcePage: (query) => Effect.flatMap(readIssues(query), sourcesOf(query.cursors)),
        stateNames: Effect.fn("WorkflowForge.issues.stateNames")(function* (project) {
          const failed = (cause: IssueError) =>
            forgeFailure("Could not read the tracker's states", cause);
          const scope = yield* issues
            .projectScope(yield* projectIdOf(project))
            .pipe(Effect.mapError(failed));
          const listed = yield* issues
            .list({ projectId: scope.projectId, state: "open", limit: 1 })
            .pipe(Effect.mapError(failed));
          const filters = listed.trackers.some(
            (tracker) => tracker.capabilities?.filtersStateName === true,
          );
          if (!filters) return null;
          const candidates = yield* issues
            .candidates({
              projectId: scope.projectId,
              tracker: scope.tracker,
              host: scope.host,
              scope: scope.scope,
            })
            .pipe(Effect.mapError(failed));
          // A tracker that names its states but gave none cannot say one is gone: the read waits.
          if (candidates.states === undefined) {
            return yield* new WorkflowForgeError({
              reason: "The tracker did not give its states",
              trouble: "unavailable",
            });
          }
          return candidates.states.map((state) => state.name);
        }),
        servicesOf,
        allServices: Effect.gen(function* () {
          const shells = yield* projects
            .listShells()
            .pipe(Effect.mapError((cause) => forgeFailure("Could not read the projects", cause)));
          const found: Record<
            string,
            { readonly issues: string | null; readonly pullRequests: string | null }
          > = {};
          // Side by side, each given a moment: a slow project does not hold the editor up.
          const each = yield* Effect.forEach(
            shells,
            (shell) =>
              servicesOf(shell.id).pipe(
                Effect.timeoutOption(SERVICES_WITHIN),
                Effect.map((services) => [shell.id, Option.getOrNull(services)] as const),
                Effect.orElseSucceed(() => [shell.id, null] as const),
              ),
            { concurrency: 8 },
          );
          for (const [project, services] of each) {
            if (services !== null && (services.issues !== null || services.pullRequests !== null)) {
              found[project] = services;
            }
          }
          return found;
        }),
        labelNames: Effect.fn("WorkflowForge.issues.labelNames")(function* (project) {
          const failed = (cause: IssueError) =>
            forgeFailure("Could not read the tracker's labels", cause);
          const scope = yield* issues
            .projectScope(yield* projectIdOf(project))
            .pipe(Effect.mapError(failed));
          const candidates = yield* issues
            .candidates({
              projectId: scope.projectId,
              tracker: scope.tracker,
              host: scope.host,
              scope: scope.scope,
            })
            .pipe(Effect.mapError(failed));
          return (candidates.labelsTruncated ?? candidates.truncated) ||
            candidates.labels.length === 0
            ? null
            : candidates.labels.map((label) => label.name);
        }),
        listsByCreation: Effect.fn("WorkflowForge.issues.listsByCreation")(function* (project) {
          const result = yield* issues
            .list({
              projectId: yield* projectIdOf(project),
              state: "open",
              limit: 1,
              sort: "created",
            })
            .pipe(Effect.mapError((cause) => forgeFailure("Could not read the tracker", cause)));
          return (
            result.trackers.length > 0 &&
            result.trackers.every((tracker) => tracker.capabilities?.listsByCreation !== false)
          );
        }),
        read: Effect.fn("WorkflowForge.issues.read")(function* (issue, options) {
          const ref = yield* issueRef(issue);
          const detail = yield* issues
            .detail(options?.anew === true ? { ...ref, refresh: true } : ref)
            .pipe(Effect.mapError((cause) => forgeFailure("Could not read the issue", cause)));
          yield* noteReference(issueReference(ref, detail));
          return detail;
        }),
        // Another team's issue resolves through a project that lends its account, read-only.
        owns: Effect.fn("WorkflowForge.issues.owns")(function* (issue) {
          const projectId = yield* projectIdOf(issue.project);
          const resolved = yield* issues.resolveUrl(issue.url, projectId).pipe(
            Effect.mapError(
              (cause) =>
                new WorkflowForgeError({
                  reason: `Could not find the issue at ${issue.url}`,
                  cause,
                }),
            ),
          );
          return resolved.projectId === projectId && resolved.writable;
        }),
        comment: Effect.fn("WorkflowForge.issues.comment")(function* (issue, body) {
          const ref = yield* issueRef(issue);
          yield* issues
            .comment({ ...ref, body })
            .pipe(
              Effect.mapError((cause) => forgeFailure("Could not comment on the issue", cause)),
            );
          yield* issueTouched(ref, issue);
        }),
        setState: Effect.fn("WorkflowForge.issues.setState")(function* (issue, state) {
          const ref = yield* issueRef(issue);
          yield* issues
            .setState({ ...ref, state })
            .pipe(
              Effect.mapError((cause) => forgeFailure("Could not change the issue's state", cause)),
            );
          yield* issueTouched(ref, issue);
        }),
        update: Effect.fn("WorkflowForge.issues.update")(function* (issue, change) {
          const ref = yield* issueRef(issue);
          yield* issues
            .update({
              ...ref,
              ...(change.labels === undefined ? {} : { labels: change.labels }),
              ...(change.assignees === undefined ? {} : { assignees: change.assignees }),
              ...(change.priority === undefined ? {} : { priority: change.priority }),
            })
            .pipe(Effect.mapError((cause) => forgeFailure("Could not change the issue", cause)));
          yield* issueTouched(ref, issue);
        }),
        create: Effect.fn("WorkflowForge.issues.create")(function* (input) {
          const scope = yield* issues.projectScope(yield* projectIdOf(input.project)).pipe(
            Effect.mapError(
              (cause) =>
                new WorkflowForgeError({
                  reason: "Could not find the project's issue tracker",
                  cause,
                }),
            ),
          );
          const created = yield* issues
            .create({
              projectId: scope.projectId,
              tracker: scope.tracker,
              host: scope.host,
              scope: scope.scope,
              title: input.title,
              body: input.body ?? "",
              labels: [...(input.labels ?? [])],
              assignees: [...(input.assignees ?? [])],
            })
            .pipe(Effect.mapError((cause) => forgeFailure("Could not file the issue", cause)));
          yield* noteReference({
            ...issueReference({ ...scope, key: created.key }),
            title: input.title,
            url: created.url,
            state: "open",
          });
          yield* madeBy(creations, created.url);
          return created;
        }),
      },
      pullRequests: {
        list: (query) =>
          readPullRequests(query).pipe(
            Effect.flatMap(strictPage),
            Effect.map((page) => page.entries),
          ),
        listPage: (query) => Effect.flatMap(readPullRequests(query), strictPage),
        sourcePage: (query) => Effect.flatMap(readPullRequests(query), sourcesOf(undefined)),
        notListingByCreation: Effect.fn("WorkflowForge.pullRequests.notListingByCreation")(
          function* (project) {
            const result = yield* pullRequests
              .list({ projectId: yield* projectIdOf(project), state: "open", limit: 1 })
              .pipe(Effect.mapError((cause) => forgeFailure("Could not read the host", cause)));
            return result.providers
              .filter((provider) => provider.listsByCreation !== true)
              .map((provider) => provider.host);
          },
        ),
        read: Effect.fn("WorkflowForge.pullRequests.read")(function* (pullRequest, options) {
          const ref = yield* pullRequestRef(pullRequest);
          if (options?.anew === true) yield* pullRequests.invalidate({ reference: ref });
          // Fresh, not a held copy: checks that passed before a push must not end a wait after it.
          const detail = yield* pullRequests
            .detail({ ...ref, allowStale: false })
            .pipe(
              Effect.mapError((cause) => forgeFailure("Could not read the pull request", cause)),
            );
          yield* pullRequestTouched(ref, detail);
          return detail;
        }),
        owns: (pullRequest) => Effect.map(repositoryOf(pullRequest), ({ isOwn }) => isOwn),
        comment: Effect.fn("WorkflowForge.pullRequests.comment")(function* (pullRequest, body) {
          const ref = yield* pullRequestRef(pullRequest);
          yield* pullRequests.comment({ ...ref, body }).pipe(
            Effect.mapError(
              (cause) =>
                new WorkflowForgeError({
                  reason: "Could not comment on the pull request",
                  cause,
                }),
            ),
          );
          yield* pullRequestTouched(ref, seenOf(pullRequest));
        }),
        comments: Effect.fn("WorkflowForge.pullRequests.comments")(function* (pullRequest) {
          const ref = yield* pullRequestRef(pullRequest);
          const failed = (cause: PullRequestService.PullRequestError) =>
            forgeFailure("Could not read the pull request", cause);
          const detail = yield* pullRequests
            .detail({ ...ref, allowStale: false })
            .pipe(Effect.mapError(failed));
          yield* pullRequestTouched(ref, detail);
          const activity = yield* pullRequests.activity(ref).pipe(Effect.mapError(failed));
          return {
            comments: activity.comments,
            viewer: detail.viewer,
            service: detail.provider,
            url: detail.url,
            truncated: activity.commentsTruncated,
          };
        }),
        label: Effect.fn("WorkflowForge.pullRequests.label")(function* (pullRequest, labels) {
          const ref = yield* pullRequestRef(pullRequest);
          yield* pullRequests
            .setLabels({ ...ref, labels, applied: true })
            .pipe(
              Effect.mapError((cause) => forgeFailure("Could not label the pull request", cause)),
            );
          yield* pullRequestTouched(ref, seenOf(pullRequest));
        }),
        act: Effect.fn("WorkflowForge.pullRequests.act")(function* (pullRequest, action, options) {
          const ref = yield* pullRequestRef(pullRequest);
          yield* pullRequests
            .runAction({
              ...ref,
              action,
              ...(options?.mergeMethod === undefined ? {} : { mergeMethod: options.mergeMethod }),
              ...(options?.expectedHeadSha === undefined
                ? {}
                : { expectedHeadSha: options.expectedHeadSha }),
            })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new WorkflowForgeError({ reason: `Could not ${action} the pull request`, cause }),
              ),
            );
          yield* pullRequestTouched(ref, seenOf(pullRequest));
        }),
      },
    });
  }),
);
