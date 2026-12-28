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
  type ForgeSource,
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
  /** Descriptions, by address: no listing gives them. */
  const bodies = new Map<string, string>();
  const states: Array<string> = [];
  const merged: Array<{ readonly url: string; readonly headSha: string | undefined }> = [];
  /** How many times each project was listed. */
  const listings: Array<string> = [];
  /** How far the tracker's clock is from this computer's, in milliseconds, and whether it says. */
  const clock = { skew: 0, said: false };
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

  /** Where what left the project is now, by the address it had: that one still finds it. */
  const gone = new Map<string, string>();
  const nowAt = (address: IssueAddress | PullRequestAddress) =>
    gone.get(urlOf(address)) ?? urlOf(address);
  const isOwn = (url: string) => ![...gone.values()].includes(url);
  /** Moves an issue or a pull request to an address that is not the project's. */
  const moveAway = (from: string, to: string) => {
    gone.set(from, to);
    for (const held of [issues, pullRequests]) {
      for (const [index, item] of held.entries()) {
        if (item.url === from) Object.assign(held, { [index]: { ...item, url: to } });
      }
    }
  };

  const issueAt = (address: IssueAddress) =>
    issues.find((issue) => issue.url === nowAt(address) || issue.key === urlOf(address));
  // By its address, only in the project's own repositories, as the real one looks.
  const pullRequestAt = (address: PullRequestAddress) =>
    pullRequests.find(
      (pullRequest) =>
        (!("project" in address) || pullRequest.projectId === address.project) &&
        (pullRequest.url === nowAt(address) || String(pullRequest.number) === urlOf(address)),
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
    body: bodies.get(issue.url) ?? "",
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
      body: bodies.get(pullRequest.url) ?? "",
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
    /** Why it does not name its states. */
    names: null as string | null,
    trouble: "disconnected" as ForgeTrouble,
    /** Another service there waits for the owner. */
    isLost: undefined as boolean | undefined,
    /** Projects that fail for a reason of their own, whatever the others do. */
    projects: new Map<string, ForgeTrouble>(),
  };
  /** Done once, as the next listing is asked for and before it is answered. */
  const once: { listed: Effect.Effect<void> } = { listed: Effect.void };
  /** Services that answer their first page, then fail on the ones after it. */
  const failsPastFirst = new Set<string>();
  /**
   * Services, repositories or keys that answer nothing, while the project's others do, and those never
   * connected: what they hold is not listed.
   */
  const muted = new Set<string>();
  const disconnected = new Set<string>();
  /** The same, for what its service no longer finds. */
  const notFound = new Set<string>();
  /** The repositories every project has, even with no pull request. */
  const repositories: Array<string> = ["acme/web"];
  /** Sources a project no longer has, though their items are still held here. */
  const unlinked = new Set<string>();
  const keyOf = (item: Issue | PullRequest) =>
    `${item.host} ${"key" in item ? item.scope : item.repository}`.toLowerCase();
  const nameOf = (item: Issue | PullRequest) => ("key" in item ? item.tracker : item.repository);
  /**
   * One page of each source from `cursors` on, as the real listings give them: a source not named
   * when carrying on adds nothing, and one that fails keeps its cursor.
   */
  const sourcesFor = <A extends Issue | PullRequest>(
    /** Everything held, to know the sources; `suiting` is what the listing asks for. */
    all: ReadonlyArray<A>,
    suiting: ReadonlyArray<A>,
    query: {
      readonly project: string;
      readonly limit?: number | undefined;
      readonly cursors?: Readonly<Record<string, string>> | undefined;
    },
    extra: ReadonlyArray<{ readonly key: string; readonly name: string }>,
  ): ReadonlyArray<ForgeSource<A>> => {
    const size = query.limit ?? 30;
    const names = new Map([
      ...extra.map(({ key, name }) => [key, name] as const),
      ...all
        .filter((item) => item.projectId === query.project)
        .map((item) => [keyOf(item), nameOf(item)] as const),
    ]);
    return [...names].flatMap(([key, name]): ReadonlyArray<ForgeSource<A>> => {
      const cursor = query.cursors?.[key];
      if (unlinked.has(key) || (query.cursors !== undefined && cursor === undefined)) return [];
      const source = { key, name, ...(clock.said ? { clockAhead: clock.skew } : {}) };
      if (disconnected.has(name)) return [{ ...source, state: "unconnected", entries: [] }];
      if (notFound.has(name) || notFound.has(key)) {
        return [{ ...source, state: "unconnected", isMissing: true, entries: [] }];
      }
      if (muted.has(name) || muted.has(key) || (cursor !== undefined && failsPastFirst.has(name))) {
        return [
          {
            ...source,
            state: "down",
            entries: [],
            ...(cursor === undefined ? {} : { cursors: { [key]: cursor } }),
          },
        ];
      }
      const held = suiting.filter((item) => keyOf(item) === key);
      const next = Number(cursor ?? 0) + size;
      return [
        {
          ...source,
          state: "read",
          entries: held.slice(Number(cursor ?? 0), next),
          ...(next < held.length ? { cursors: { [key]: String(next) } } : {}),
        },
      ];
    });
  };
  /** As the real one: a first page none of the sources answered fails. */
  const answered = <A extends Issue | PullRequest>(
    sources: ReadonlyArray<ForgeSource<A>>,
    cursors: object | undefined,
  ) =>
    cursors !== undefined || sources.length === 0 || sources.some(({ state }) => state === "read")
      ? Effect.succeed(sources)
      : Effect.fail(
          sources.every(({ state }) => state === "unconnected")
            ? new WorkflowForgeError({
                reason: "No service is connected.",
                trouble: "disconnected",
                unread: [...new Set(sources.map(({ name }) => name))],
              })
            : new WorkflowForgeError({ reason: "No service answers.", trouble: "unavailable" }),
        );
  const issuesFor = (query: IssueQuery) => {
    const by = query.sort === "created" ? "createdAt" : "updatedAt";
    return issues
      .filter(
        (issue) =>
          issue.projectId === query.project &&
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
      const own = failing.projects.get(what.slice(what.indexOf(":") + 1));
      const reads = failing.reads ?? (own === undefined ? null : "This project cannot be read");
      return Effect.andThen(
        meanwhile,
        reads === null
          ? Effect.void
          : Effect.fail(
              new WorkflowForgeError({
                reason: reads,
                trouble: own ?? failing.trouble,
                isLost: failing.isLost,
                service: "linear",
                account: "linear.app",
                project: "atelier",
              }),
            ),
      );
    });

  const service = WorkflowForge.of({
    ...unavailable,
    issues: {
      ...unavailable.issues,
      list: (query) =>
        Effect.map(listed(`issues:${query.project}`), () =>
          issuesFor(query)
            .filter(({ tracker }) => !muted.has(tracker) && !disconnected.has(tracker))
            .slice(0, query.limit ?? 30),
        ),
      sourcePage: (query) =>
        Effect.flatMap(listed(`issues:${query.project}`), () =>
          answered(
            sourcesFor(issues, issuesFor(query), query, [
              { key: "linear.app vel", name: "linear" },
              { key: "github.com acme/web", name: "github" },
            ]),
            query.cursors,
          ),
        ),
      listsByCreation: () => Effect.sync(() => can.issuesByCreation),
      stateNames: () =>
        Effect.suspend(() =>
          failing.names === null
            ? Effect.succeed(can.states)
            : Effect.fail(new WorkflowForgeError({ reason: failing.names })),
        ),
      labelNames: () => Effect.sync(() => can.labels),
      servicesOf: () => Effect.succeed({ issues: "linear", pullRequests: "github" }),
      allServices: Effect.succeed({ "project-1": { issues: "linear", pullRequests: "github" } }),
      owns: ({ url }) =>
        Effect.succeed(url.startsWith("https://linear.app/atelier/") && isOwn(url)),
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
        Effect.map(listed(`pullRequests:${query.project}`), () =>
          pullRequestsFor(query)
            .filter(({ repository }) => !muted.has(repository))
            .slice(0, query.limit ?? 30),
        ),
      // By creation, as the hosts do: one page, nothing past it.
      sourcePage: (query) =>
        Effect.flatMap(listed(`pullRequests:${query.project}`), () =>
          answered(
            sourcesFor(
              pullRequests,
              pullRequestsFor(query),
              query,
              repositories.map((name) => ({ key: `github.com ${name}`, name })),
            ).map(({ cursors: _none, ...source }) => source),
            undefined,
          ),
        ),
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
      owns: ({ url }) => Effect.succeed(isOwn(url)),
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
    bodies,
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
    notFound,
    failsPastFirst,
    repositories,
    unlinked,
    moveAway,
    service,
  };
};
