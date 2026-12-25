// A tracker and a git host for automation tests, that do what the real ones do with a listing's
// filters, order and limit, and keep each issue's and pull request's own conversation.
import {
  type IssueComment,
  type IssueDetail,
  IssueTrackerKind,
  type PullRequestComment,
  PullRequestDetail,
  ProjectId,
  SourceControlProviderKind,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  type ForgeTrouble,
  type Issue,
  type IssueAddress,
  type IssueQuery,
  PullRequest,
  type PullRequestAddress,
  type PullRequestQuery,
  unavailable,
  WorkflowForge,
  WorkflowForgeError,
} from "../../workflows/WorkflowForge.ts";

/** The account the automations act as. */
export const VIEWER = "yunoo";
const viewer = { login: VIEWER, name: null, avatarUrl: null };

export const issueOf = (input: {
  readonly key: string;
  readonly createdAt: string;
  /** When it last changed; when it was created by default. */
  readonly updatedAt?: string;
  readonly state?: string;
  readonly project?: string;
  readonly labels?: ReadonlyArray<string>;
  readonly title?: string;
  readonly author?: string;
  /** The service it is on; Linear by default. */
  readonly tracker?: string;
}): Issue => ({
  projectId: ProjectId.make(input.project ?? "project-1"),
  projectTitle: "atelier",
  tracker: IssueTrackerKind.make(input.tracker ?? "linear"),
  ...(input.tracker === "github"
    ? { host: "github.com", scope: "acme/web" }
    : { host: "linear.app", scope: "VEL" }),
  key: `VEL-${input.key}`,
  displayKey: `VEL-${input.key}`,
  title: input.title ?? `Issue ${input.key}`,
  url: `https://linear.app/atelier/issue/VEL-${input.key}`,
  author: input.author === undefined ? null : { login: input.author, name: null, avatarUrl: null },
  state: { name: input.state ?? "Triage", category: "open" },
  createdAt: input.createdAt,
  updatedAt: input.updatedAt ?? input.createdAt,
  closedAt: null,
  assignees: [],
  labels: (input.labels ?? []).map((name) => ({ name, color: null })),
  commentCount: 0,
});

/** A pull request as the host holds it: a listing and a read each give a part of it. */
type HeldPullRequest = PullRequest & { readonly headSha: string };
// Decoding drops the fields the real answer does not have.
const listedRow = Schema.decodeUnknownSync(Schema.toType(PullRequest));
const readDetail = Schema.decodeUnknownSync(Schema.toType(PullRequestDetail));

export const pullRequestOf = (input: {
  readonly number: number;
  readonly createdAt: string;
  readonly project?: string;
  readonly headSha?: string;
  readonly repository?: string;
  readonly state?: PullRequest["state"];
  readonly labels?: ReadonlyArray<string>;
}): HeldPullRequest => ({
  provider: SourceControlProviderKind.make("github"),
  host: "github.com",
  projectId: ProjectId.make(input.project ?? "project-1"),
  projectTitle: "atelier",
  repository: input.repository ?? "acme/web",
  number: input.number,
  title: `Pull request ${input.number}`,
  url: `https://github.com/${input.repository ?? "acme/web"}/pull/${input.number}`,
  author: null,
  headBranch: "feature",
  baseBranch: "main",
  state: input.state ?? "open",
  isDraft: false,
  mergeability: "mergeable",
  additions: 0,
  deletions: 0,
  createdAt: input.createdAt,
  updatedAt: input.createdAt,
  viewerReviewRequested: false,
  labels: (input.labels ?? []).map((name) => ({ name, color: null })),
  headSha: input.headSha ?? "aaaaaaa1111111",
});

const urlOf = (address: IssueAddress | PullRequestAddress) =>
  "url" in address ? address.url : "key" in address ? address.key : String(address.number);

export const fakeTracker = () => {
  const issues: Array<Issue> = [];
  const pullRequests: Array<HeldPullRequest> = [];
  const issueComments = new Map<string, Array<IssueComment>>();
  const pullRequestComments = new Map<string, Array<PullRequestComment>>();
  const states: Array<string> = [];
  const merged: Array<{ readonly url: string; readonly headSha: string | undefined }> = [];
  /** How many times each project was listed. */
  const listings: Array<string> = [];
  /** How far the tracker's clock is from this computer's, in milliseconds. */
  const clock = { skew: 0 };
  const now = Effect.map(DateTime.now, (at) =>
    DateTime.formatIso(DateTime.makeUnsafe(DateTime.toEpochMillis(at) + clock.skew)),
  );
  /** On, the next write is made and then fails, as a server stopped before it could note it. */
  const cut = { afterNextWrite: false };
  const written = Effect.suspend(() => {
    if (!cut.afterNextWrite) return Effect.void;
    cut.afterNextWrite = false;
    return Effect.fail(new WorkflowForgeError({ reason: "The server stopped." }));
  });

  const issueAt = (address: IssueAddress) =>
    issues.find((issue) => issue.url === urlOf(address) || issue.key === urlOf(address));
  // By its address, only in the project's own repositories, as the real one looks.
  const pullRequestAt = (address: PullRequestAddress) =>
    pullRequests.find(
      (pullRequest) =>
        (!("project" in address) || pullRequest.projectId === address.project) &&
        (pullRequest.url === urlOf(address) || String(pullRequest.number) === urlOf(address)),
    );
  const missing = (what: string) => new WorkflowForgeError({ reason: `No ${what} here.` });

  const detailOf = (issue: Issue): IssueDetail => ({
    ...issue,
    writable: true,
    capabilities: {
      create: true,
      edit: true,
      comment: true,
      labels: true,
      assignees: true,
      reactions: false,
      templates: false,
      linkedPullRequests: false,
      events: false,
      search: true,
    },
    states:
      can.states === null
        ? [
            { name: "Open", category: "open" },
            { name: "Closed", category: "closed" },
          ]
        : [
            { name: "Triage", category: "open" },
            { name: "Todo", category: "open" },
          ],
    viewerPermissions: { setState: true, comment: true, edit: true, labels: true, assignees: true },
    viewer: VIEWER,
    body: "",
    comments: issueComments.get(issue.url) ?? [],
    commentsCursor: null,
    events: [],
    linkedPullRequests: [],
  });

  const pullRequestDetailOf = (pullRequest: HeldPullRequest) =>
    readDetail({
      ...pullRequest,
      capabilities: {
        diff: true,
        comment: true,
        actions: [],
        mergeMethods: [],
        search: false,
        checksAlwaysReport: true,
        review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
        reviewers: { request: false, listCandidates: false },
      },
      viewerPermissions: {
        actions: [],
        comment: true,
        resolve: true,
        verdicts: [],
        requestReviewers: false,
      },
      workspaceRoot: "/workspace/atelier",
      body: "",
      changedFiles: 0,
      mergedAt: null,
      closedAt: null,
      reviewers: [],
      checks: [],
      mergeCapabilities: { merge: true, squash: true, rebase: true },
      viewer: VIEWER,
    });

  /** On, reads fail with this, as a disconnected account or a reached limit does. */
  const failing = {
    reads: null as string | null,
    trouble: "disconnected" as ForgeTrouble,
  };
  /** Done once, as the next listing is asked for and before it is answered. */
  const once: { listed: Effect.Effect<void> } = { listed: Effect.void };
  /** Services that answer their first page, then fail on the ones after it. */
  const failsPastFirst = new Set<string>();
  /**
   * One page of each source from `cursors` on, merged newest first, as the real listings give
   * them: a source not named when carrying on adds nothing, and one that fails keeps its cursor.
   */
  const paged = <A extends Issue | PullRequest>(
    all: ReadonlyArray<A>,
    query: {
      readonly limit?: number | undefined;
      readonly sort?: "created" | "updated" | undefined;
      readonly cursors?: Readonly<Record<string, string>> | undefined;
    },
  ) => {
    const size = query.limit ?? 30;
    const cursors: Record<string, string> = {};
    const entries: Array<A> = [];
    const unanswered = new Set<string>();
    const sourceOf = (item: A) =>
      `${item.host} ${"key" in item ? item.scope : item.repository}`.toLowerCase();
    for (const source of new Set(all.map(sourceOf))) {
      const cursor = query.cursors?.[source];
      if (query.cursors !== undefined && cursor === undefined) continue;
      const held = all.filter((item) => sourceOf(item) === source);
      const tracker = held.flatMap((item) => ("tracker" in item ? [item.tracker] : []))[0];
      if (cursor !== undefined && tracker !== undefined && failsPastFirst.has(tracker)) {
        cursors[source] = cursor;
        unanswered.add(tracker);
        continue;
      }
      const next = Number(cursor ?? 0) + size;
      entries.push(...held.slice(Number(cursor ?? 0), next));
      if (next < held.length) cursors[source] = String(next);
    }
    const by = query.sort === "created" ? "createdAt" : "updatedAt";
    return {
      entries: entries.toSorted((left, right) => right[by].localeCompare(left[by])),
      cursors: Object.keys(cursors).length === 0 ? undefined : cursors,
      unanswered: [...unanswered],
    };
  };
  /** Services that answer nothing, while the project's others do: their issues are not listed. */
  const muted = new Set<string>();
  /** Services never connected: their issues are not listed, and nothing says so. */
  const disconnected = new Set<string>();
  const issuesFor = (query: IssueQuery) => {
    const by = query.sort === "created" ? "createdAt" : "updatedAt";
    return issues
      .filter(
        (issue) =>
          issue.projectId === query.project &&
          !muted.has(issue.tracker) &&
          !disconnected.has(issue.tracker) &&
          (query.state === "all" ||
            (query.state === "closed"
              ? issue.state.category !== "open"
              : issue.state.category === "open")) &&
          (query.labels ?? []).every((label) =>
            issue.labels.some((carried) => carried.name === label),
          ) &&
          (query.assignee === undefined ||
            issue.assignees.some((assignee) => assignee.login === query.assignee)) &&
          (query.stateName === undefined || issue.state.name === query.stateName),
      )
      .toSorted((left, right) => right[by].localeCompare(left[by]));
  };
  const pullRequestsFor = (query: PullRequestQuery) => {
    const by = query.sort === "created" ? "createdAt" : "updatedAt";
    return pullRequests
      .filter(
        (pullRequest) =>
          pullRequest.projectId === query.project &&
          (query.state === "all" || pullRequest.state === (query.state ?? "open")),
      )
      .map((pullRequest) => listedRow(pullRequest))
      .toSorted((left, right) => right[by].localeCompare(left[by]));
  };
  /** What the services can list newest created first; a create that fails before it writes. */
  const can = {
    issuesByCreation: true,
    pullRequestsByCreation: true,
    create: true,
    comment: true,
    /** The workflow states a listing narrows to; null for a tracker of open and closed only. */
    states: ["Backlog", "Triage", "Todo"] as ReadonlyArray<string> | null,
    /** The project's labels; null when the tracker does not say them all. */
    labels: null as ReadonlyArray<string> | null,
    /** Off, the tracker refuses to change a state, labels or assignees. */
    write: true,
  };
  const refused = new WorkflowForgeError({ reason: "The tracker refused." });
  const listed = (what: string) =>
    Effect.suspend(() => {
      listings.push(what);
      const meanwhile = once.listed;
      once.listed = Effect.void;
      return failing.reads === null
        ? meanwhile
        : Effect.fail(
            new WorkflowForgeError({
              reason: failing.reads,
              trouble: failing.trouble,
              service: "linear",
              account: "linear.app",
              project: "atelier",
            }),
          );
    });

  const service = WorkflowForge.of({
    ...unavailable,
    issues: {
      ...unavailable.issues,
      list: (query) =>
        Effect.as(listed(`issues:${query.project}`), paged(issuesFor(query), query).entries),
      listPage: (query) =>
        Effect.map(listed(`issues:${query.project}`), () => {
          const { unanswered, ...page } = paged(issuesFor(query), query);
          const silent = [...muted, ...unanswered];
          return { ...page, ...(silent.length === 0 ? {} : { unanswered: silent }) };
        }),
      listsByCreation: () => Effect.sync(() => can.issuesByCreation),
      stateNames: () => Effect.sync(() => can.states),
      labelNames: () => Effect.sync(() => can.labels),
      servicesOf: () => Effect.succeed({ issues: "linear", pullRequests: "github" }),
      allServices: Effect.succeed({ "project-1": { issues: "linear", pullRequests: "github" } }),
      owns: (address) => Effect.succeed(address.url.startsWith("https://linear.app/atelier/")),
      read: (address) =>
        Effect.suspend(() => {
          const issue = issueAt(address);
          return issue === undefined
            ? Effect.fail(missing("issue"))
            : Effect.succeed(detailOf(issue));
        }),
      comment: (address, body) =>
        Effect.gen(function* () {
          if (!can.comment)
            return yield* new WorkflowForgeError({ reason: "The tracker refused." });
          const issue = issueAt(address);
          if (issue === undefined) return yield* missing("issue");
          const comments = issueComments.get(issue.url) ?? [];
          comments.push({
            id: `${issue.key}-${comments.length + 1}`,
            author: viewer,
            body,
            createdAt: yield* now,
            url: `${issue.url}#comment-${comments.length + 1}`,
          });
          issueComments.set(issue.url, comments);
          yield* written;
        }),
      setState: (address, state) =>
        Effect.gen(function* () {
          if (!can.write) return yield* refused;
          states.push(state);
          const at = issues.findIndex((issue) => issue.url === urlOf(address));
          const issue = issues[at];
          if (issue === undefined) return;
          const category = can.states === null && state === "Closed" ? "closed" : "open";
          issues[at] = { ...issue, state: { name: state, category }, updatedAt: yield* now };
          yield* written;
        }),
      update: (address, change) =>
        Effect.gen(function* () {
          if (!can.write) return yield* refused;
          const at = issues.findIndex(
            (issue) => issue.url === urlOf(address) || issue.key === urlOf(address),
          );
          const issue = issues[at];
          if (issue === undefined) return yield* missing("issue");
          issues[at] = {
            ...issue,
            ...(change.labels === undefined
              ? {}
              : {
                  // As GitHub does: a label written in another case is the one that exists.
                  labels: change.labels.map((name) => ({
                    name:
                      can.labels?.find((known) => known.toLowerCase() === name.toLowerCase()) ??
                      name,
                    color: null,
                  })),
                }),
            ...(change.assignees === undefined
              ? {}
              : {
                  assignees: change.assignees.map((login) => ({
                    login,
                    name: null,
                    avatarUrl: null,
                  })),
                }),
            updatedAt: yield* now,
          };
          yield* written;
        }),
      create: (input) =>
        Effect.gen(function* () {
          if (!can.create) return yield* new WorkflowForgeError({ reason: "The tracker refused." });
          const key = String(100 + issues.length);
          const issue = issueOf({
            key,
            createdAt: yield* now,
            project: input.project,
            title: input.title,
            author: VIEWER,
          });
          issues.push(issue);
          yield* written;
          return { key: issue.key, displayKey: issue.displayKey, url: issue.url };
        }),
    },
    pullRequests: {
      ...unavailable.pullRequests,
      list: (query) =>
        Effect.as(
          listed(`pullRequests:${query.project}`),
          paged(pullRequestsFor(query), query).entries,
        ),
      // By creation, as the hosts do: one page, nothing past it.
      listPage: (query) =>
        Effect.map(listed(`pullRequests:${query.project}`), () => {
          const { entries, cursors } = paged(pullRequestsFor(query), query);
          return { entries, cursors: query.sort === "created" ? undefined : cursors };
        }),
      notListingByCreation: () =>
        Effect.sync(() => (can.pullRequestsByCreation ? [] : ["git.example.com"])),
      read: (address) =>
        Effect.suspend(() => {
          const pullRequest = pullRequestAt(address);
          return pullRequest === undefined
            ? Effect.fail(
                new WorkflowForgeError({
                  reason: `${urlOf(address)} is not in a repository of the project.`,
                }),
              )
            : Effect.succeed(pullRequestDetailOf(pullRequest));
        }),
      comments: (address) =>
        Effect.sync(() => ({
          comments: pullRequestComments.get(pullRequestAt(address)?.url ?? "") ?? [],
          viewer: VIEWER,
        })),
      comment: (address, body) =>
        Effect.gen(function* () {
          const pullRequest = pullRequestAt(address);
          if (pullRequest === undefined) return yield* missing("pull request");
          const comments = pullRequestComments.get(pullRequest.url) ?? [];
          comments.push({
            id: `${pullRequest.number}-${comments.length + 1}`,
            kind: "issue-comment",
            author: viewer,
            body,
            createdAt: yield* now,
            url: `${pullRequest.url}#issuecomment-${comments.length + 1}`,
            path: null,
            reviewState: null,
          });
          pullRequestComments.set(pullRequest.url, comments);
          yield* written;
        }),
      label: (address, labels) =>
        Effect.gen(function* () {
          const at = pullRequests.findIndex((each) => each.url === urlOf(address));
          const pullRequest = pullRequests[at];
          if (pullRequest === undefined) return yield* missing("pull request");
          const added = labels.map((name) => ({ name, color: null }));
          pullRequests[at] = { ...pullRequest, labels: [...pullRequest.labels, ...added] };
          yield* written;
        }),
      act: (address, _action, options) =>
        Effect.gen(function* () {
          const pullRequest = pullRequestAt(address);
          if (pullRequest === undefined) return yield* missing("pull request");
          // As the host does: a merge pinned to a commit refuses once the head moved.
          if (
            options?.expectedHeadSha !== undefined &&
            options.expectedHeadSha !== pullRequest.headSha
          ) {
            return yield* new WorkflowForgeError({ reason: "The head moved." });
          }
          merged.push({ url: pullRequest.url, headSha: options?.expectedHeadSha });
          yield* written;
        }),
    },
  });
  return {
    issues,
    pullRequests,
    issueComments,
    pullRequestComments,
    states,
    merged,
    listings,
    can,
    clock,
    cut,
    failing,
    once,
    muted,
    disconnected,
    failsPastFirst,
    service,
  };
};
