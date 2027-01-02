import {
  ProjectId,
  type PullRequestActivity,
  type PullRequestActor,
  type PullRequestCapabilities,
  type PullRequestChangeBreakdown,
  type PullRequestChecks,
  type PullRequestDetail,
  type PullRequestDiffFileContentsResult,
  type PullRequestDiffResult,
  type PullRequestFilterOptions,
  type PullRequestLinkedThreadsResult,
  type PullRequestListEntry,
  type PullRequestListInput,
  type PullRequestListResult,
  type PullRequestListStatsResult,
  type PullRequestPreview,
  type PullRequestRef,
  type PullRequestSummary,
  SourceControlProviderKind,
  ThreadId,
} from "@yunoo/contracts";

import { DEMO_CHANGED_FILES, type DemoChangedFile } from "./changedFiles.ts";
import {
  DEMO_GIT_HOST,
  DEMO_WORKSPACE_ROOT,
  type DemoPullRequest,
  type DemoState,
  type DemoThread,
  demoPullRequestMergedAt,
  demoRepository,
  demoPullRequestUrl,
  demoThreadOfPullRequest,
  iso,
} from "./scenario.ts";

const PROVIDER = SourceControlProviderKind.make("github");
const VIEWER = "demo";
const BASE_BRANCH = "main";
const HEAD_SHA = "9c41d7e2b58f4a6093d1c7b2e85f60a4d3b19e72";
const MERGE_SHA = "4f0a8b36c2d97e15b8a4f3c60d72e9158ab3c6d4";

/** Merging is all the demo does to its pull request, so it is all the screens may offer. */
const CAPABILITIES: PullRequestCapabilities = {
  diff: true,
  comment: false,
  actions: ["merge"],
  mergeMethods: ["squash"],
  search: false,
  review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
  reviewers: { request: false, listCandidates: false },
};

interface DemoOpenedPullRequest {
  readonly thread: DemoThread;
  readonly pr: DemoPullRequest;
  readonly mergedAt: number | null;
}

const openedPullRequests = (state: DemoState): ReadonlyArray<DemoOpenedPullRequest> =>
  state.threads.flatMap((thread) =>
    thread.pullRequest === undefined
      ? []
      : [{ thread, pr: thread.pullRequest, mergedAt: demoPullRequestMergedAt(state, thread.id) }],
  );

/** The pull request a screen asks for, or undefined when the demo has none of that number. */
function find(state: DemoState, reference: Pick<PullRequestRef, "number" | "repository">) {
  return openedPullRequests(state).find(
    ({ thread, pr }) =>
      pr.number === reference.number && demoRepository(thread.projectId) === reference.repository,
  );
}

const projectTitle = (state: DemoState, projectId: string) =>
  state.content.projects.find((project) => project.id === projectId)?.title ?? projectId;

const author = (state: DemoState, { thread }: DemoOpenedPullRequest): PullRequestActor => ({
  login: thread.botId,
  name: state.content.bots.find((bot) => bot.id === thread.botId)?.name ?? null,
  avatarUrl: null,
});

const stateOf = ({ mergedAt }: DemoOpenedPullRequest) => (mergedAt === null ? "open" : "merged");
const updatedAt = ({ pr, mergedAt }: DemoOpenedPullRequest) => iso(mergedAt ?? pr.openedAt);

function listEntry(state: DemoState, opened: DemoOpenedPullRequest): PullRequestListEntry {
  const { thread, pr } = opened;
  return {
    provider: PROVIDER,
    host: DEMO_GIT_HOST,
    projectId: ProjectId.make(thread.projectId),
    projectTitle: projectTitle(state, thread.projectId),
    repository: demoRepository(thread.projectId),
    number: pr.number,
    title: thread.title,
    url: demoPullRequestUrl(thread.projectId, pr.number),
    author: author(state, opened),
    headBranch: pr.branch,
    baseBranch: BASE_BRANCH,
    state: stateOf(opened),
    isDraft: false,
    mergeability: "mergeable",
    additions: pr.additions,
    deletions: pr.deletions,
    createdAt: iso(pr.openedAt),
    updatedAt: updatedAt(opened),
    viewerReviewRequested: false,
    labels: [],
    checksState: "passing",
  };
}

function isListed(entry: PullRequestListEntry, input: PullRequestListInput): boolean {
  const { filters, query } = input;
  const words = query?.toLowerCase();
  return (
    (input.state === "all" || input.state === entry.state) &&
    // The bots opened every pull request here, and none waits for a review.
    (input.involvement === undefined || input.involvement === "all") &&
    (input.projectId === undefined || input.projectId === entry.projectId) &&
    (input.projectIds === undefined || input.projectIds.includes(entry.projectId)) &&
    (input.host === undefined || input.host === entry.host) &&
    (words === undefined ||
      entry.title.toLowerCase().includes(words) ||
      `#${entry.number}`.includes(words)) &&
    filters?.draft !== "only" &&
    (filters?.review === undefined || filters.review === "none") &&
    filters?.checks !== "failing" &&
    (filters?.labels ?? []).length === 0 &&
    (filters?.author === undefined || filters.author === entry.author?.login)
  );
}

export function demoPullRequestList(
  state: DemoState,
  input: PullRequestListInput,
): PullRequestListResult {
  const projects = state.content.projects.filter(
    ({ id }) =>
      (input.projectId === undefined || input.projectId === id) &&
      (input.projectIds === undefined || input.projectIds.some((projectId) => projectId === id)),
  );
  return {
    viewers: { [DEMO_GIT_HOST]: VIEWER },
    providers:
      projects.length === 0
        ? []
        : [
            {
              host: DEMO_GIT_HOST,
              kind: PROVIDER,
              searchesOnHost: true,
              actions: [...CAPABILITIES.actions],
              projectCount: projects.length,
              projectIds: projects.map(({ id }) => ProjectId.make(id)),
              configured: true,
              detail: null,
            },
          ],
    entries: openedPullRequests(state)
      .map((opened) => listEntry(state, opened))
      .filter((entry) => isListed(entry, input)),
    errors: [],
    repositories: projects.map(({ id }) => ({
      host: DEMO_GIT_HOST,
      repository: demoRepository(id),
    })),
    truncated: false,
    nextCursors: {},
  };
}

export function demoPullRequestStats(
  state: DemoState,
  refs: ReadonlyArray<PullRequestRef>,
): PullRequestListStatsResult {
  return {
    stats: refs.flatMap((reference) => {
      const opened = find(state, reference);
      if (opened === undefined) return [];
      const { additions, deletions, number } = opened.pr;
      const { projectId, repository } = reference;
      return [{ projectId, host: DEMO_GIT_HOST, repository, number, additions, deletions }];
    }),
  };
}

/** What the filters of the list can pick: the demo's repositories have no labels. */
export function demoPullRequestFilterOptions(state: DemoState): PullRequestFilterOptions {
  const authors = new Map(
    openedPullRequests(state).map((opened) => [opened.thread.botId, author(state, opened)]),
  );
  return { labels: [], authors: [...authors.values()], references: [], truncated: false };
}

const checksOf = (pr: DemoPullRequest): PullRequestDetail["checks"] =>
  pr.checks.map((name) => ({ name, status: "success", description: null, url: null }));

export function demoPullRequestDetail(
  state: DemoState,
  reference: PullRequestRef,
): PullRequestDetail | undefined {
  const opened = find(state, reference);
  if (opened === undefined) return undefined;
  const { thread, pr, mergedAt } = opened;
  return {
    provider: PROVIDER,
    capabilities: CAPABILITIES,
    viewerPermissions: {
      actions: [...CAPABILITIES.actions],
      comment: false,
      resolve: false,
      verdicts: [],
      requestReviewers: false,
    },
    projectId: ProjectId.make(thread.projectId),
    projectTitle: projectTitle(state, thread.projectId),
    workspaceRoot: DEMO_WORKSPACE_ROOT,
    repository: demoRepository(thread.projectId),
    number: pr.number,
    title: thread.title,
    body: pr.body,
    url: demoPullRequestUrl(thread.projectId, pr.number),
    author: author(state, opened),
    state: stateOf(opened),
    isDraft: false,
    mergeability: "mergeable",
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    headBranch: pr.branch,
    headSha: HEAD_SHA,
    baseBranch: BASE_BRANCH,
    createdAt: iso(pr.openedAt),
    updatedAt: updatedAt(opened),
    mergedAt: mergedAt === null ? null : iso(mergedAt),
    ...(mergedAt === null ? {} : { mergeCommitSha: MERGE_SHA }),
    closedAt: mergedAt === null ? null : iso(mergedAt),
    reviewers: [],
    labels: [],
    checks: checksOf(pr),
    mergeCapabilities: { merge: false, squash: true, rebase: false },
    viewer: VIEWER,
    baseComparison: "up-to-date",
  };
}

export function demoPullRequestSummary(
  state: DemoState,
  reference: PullRequestRef,
): PullRequestSummary | undefined {
  const detail = demoPullRequestDetail(state, reference);
  if (detail === undefined) return undefined;
  return {
    provider: detail.provider,
    projectId: detail.projectId,
    repository: detail.repository,
    number: detail.number,
    title: detail.title,
    url: detail.url,
    state: detail.state,
    isDraft: detail.isDraft,
    headBranch: detail.headBranch,
    baseBranch: detail.baseBranch,
    closedAt: detail.closedAt,
    mergedAt: detail.mergedAt,
    updatedAt: detail.updatedAt,
    author: detail.author,
    additions: detail.additions,
    deletions: detail.deletions,
    changedFiles: detail.changedFiles,
    checksState: "passing",
    mergeability: detail.mergeability,
    stack: null,
    headSha: HEAD_SHA,
  };
}

export function demoPullRequestPreview(
  state: DemoState,
  reference: PullRequestRef,
): PullRequestPreview | undefined {
  const detail = demoPullRequestDetail(state, reference);
  if (detail === undefined) return undefined;
  const { projectId, repository, number, title, url, author: by, isDraft, createdAt } = detail;
  return {
    projectId,
    repository,
    number,
    title,
    url,
    author: by,
    state: detail.state,
    isDraft,
    createdAt,
    updatedAt: detail.updatedAt,
  };
}

export function demoPullRequestChecks(
  state: DemoState,
  reference: PullRequestRef,
): PullRequestChecks | null {
  const opened = find(state, reference);
  return opened === undefined ? null : { state: stateOf(opened), checks: checksOf(opened.pr) };
}

export function demoPullRequestActivity(
  state: DemoState,
  reference: PullRequestRef,
): PullRequestActivity | undefined {
  const opened = find(state, reference);
  if (opened === undefined) return undefined;
  const { pr } = opened;
  return {
    author: author(state, opened),
    reviewers: [],
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    reviewThreads: [],
    commits: [
      {
        oid: HEAD_SHA,
        messageHeadline: pr.commit,
        committedDate: iso(pr.openedAt),
        additions: pr.additions,
        deletions: pr.deletions,
        changedFiles: pr.changedFiles,
        authors: [author(state, opened)],
      },
    ],
  };
}

export function demoPullRequestThreads(
  state: DemoState,
  reference: PullRequestRef,
): PullRequestLinkedThreadsResult {
  const thread = demoThreadOfPullRequest(state, reference.number);
  return {
    threads:
      thread === undefined
        ? []
        : [
            {
              id: ThreadId.make(thread.id),
              projectId: ProjectId.make(thread.projectId),
              title: thread.title,
              archivedAt: null,
            },
          ],
  };
}

export function demoPullRequestBreakdown(
  state: DemoState,
  reference: PullRequestRef,
): PullRequestChangeBreakdown {
  const opened = find(state, reference);
  if (opened === undefined) return null;
  const none = { additions: 0, deletions: 0 };
  const { additions, deletions } = opened.pr;
  return { code: { additions, deletions }, tests: none, mocks: none, generated: none, docs: none };
}

const side = ({ diff }: DemoChangedFile, other: "-" | "+") =>
  diff.split("\n").filter((line) => !line.startsWith(other));

const contents = (lines: ReadonlyArray<string>) =>
  lines.map((line) => `${line.slice(1)}\n`).join("");

function filePatch(file: DemoChangedFile): string {
  return [
    `diff --git a/${file.path} b/${file.path}`,
    `--- a/${file.path}`,
    `+++ b/${file.path}`,
    `@@ -1,${side(file, "+").length} +1,${side(file, "-").length} @@`,
    file.diff,
    "",
  ].join("\n");
}

/** The whole change of the demo's pull request, which has a single commit. */
export function demoPullRequestDiff(path?: string): PullRequestDiffResult {
  return {
    patch: DEMO_CHANGED_FILES.filter((file) => path === undefined || file.path === path)
      .map(filePatch)
      .join(""),
    truncated: false,
    nextCursor: null,
  };
}

export function demoPullRequestFile(path: string): PullRequestDiffFileContentsResult | undefined {
  const file = DEMO_CHANGED_FILES.find((candidate) => candidate.path === path);
  return file === undefined
    ? undefined
    : { oldContents: contents(side(file, "+")), newContents: contents(side(file, "-")) };
}
