// A project on a TanStack Source or GitCafe repository, with the real driver, services and forge
// over an API that says where what was moved or renamed is now.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type OrchestrationProjectShell,
  ProjectId,
  SourceControlProviderKind,
} from "@yunoo/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@yunoo/contracts/settings";
import * as FeatureFlags from "@yunoo/shared/FeatureFlags";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as SourceControlRateLimit from "@yunoo/source-control-core/server/SourceControlRateLimit";
import { driver as gitCafe } from "@yunoo/source-control-gitcafe/server/driver";
import { driver as tanStackSource } from "@yunoo/source-control-tanstack-source/server/driver";
import * as TestSourceControlHost from "@yunoo/source-control-testing/TestSourceControlHost";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as KeyValueStore from "effect/persistence/KeyValueStore";

import * as IssueService from "../../issue/IssueService.ts";
import * as IssueTrackerRegistry from "../../issue/IssueTrackerRegistry.ts";
import * as IssueTrackerBindings from "../../persistence/IssueTrackerBindings.ts";
import * as PullRequestFilesViewed from "../../persistence/PullRequestFilesViewed.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../../project/RepositoryIdentityResolver.ts";
import * as PullRequestProviderRegistry from "../../pullRequest/PullRequestProviderRegistry.ts";
import * as PullRequestReadCache from "../../pullRequest/PullRequestReadCache.ts";
import * as PullRequestService from "../../pullRequest/PullRequestService.ts";
import * as ServerSettingsService from "../../serverSettings.ts";
import * as SourceControlProviderRegistry from "../../sourceControl/SourceControlProviderRegistry.ts";
import * as WorkflowForge from "../WorkflowForge.ts";

export const TITLE = "Payroll";
const AT = "2026-12-20T08:00:00.000Z";
const SHA = "c".repeat(40);
const cafeActor = {
  kind: "local",
  actorId: "act_one",
  handle: "alice",
  displayName: null,
  avatarUrl: "/avatars/one",
};
const none = { items: [], next: null };

export const HOSTS = [
  {
    kind: "tanstack-source",
    host: "source.tanstack.com",
    api: "/api/v1",
    address: { issues: "/@me/app/issues/", pulls: "/@me/app/pull/" },
    /** What it answers for a path below a repository. */
    answer: (path: string): object | undefined => {
      const row = { title: TITLE, state: "open", author: "alice", createdAt: 1_000, body: TITLE };
      if (path === "") return {};
      if (path === "/issues") return { items: [{ ...row, number: 8 }], next: null };
      if (path === "/pulls") {
        return { items: [{ ...row, number: 8, draft: false, head: "fix" }], next: null };
      }
      const issue = /^\/issues\/(\d+)$/u.exec(path);
      if (issue) return { ...row, number: Number(issue[1]), timeline: [], next: null };
      const pull = /^\/pulls\/(\d+)$/u.exec(path);
      if (pull)
        return {
          ...row,
          number: Number(pull[1]),
          draft: false,
          head: "fix",
          base: "main",
          headRepo: null,
          headSha: null,
          baseSha: null,
          mergeCommitSha: null,
          mergedAt: null,
          mergedBy: null,
          mergeable: null,
          changedFiles: null,
          changedLines: null,
        };
      return undefined;
    },
  },
  {
    kind: "gitcafe",
    host: "git.cafe",
    api: "/api",
    address: { issues: "/me/app/issues/", pulls: "/me/app/pulls/" },
    answer: (path: string): object | undefined => {
      const row = {
        title: TITLE,
        description: TITLE,
        author: cafeActor,
        createdAt: AT,
        updatedAt: AT,
        closedAt: null,
      };
      const anIssue = { ...row, stateType: "open", labels: [], assignees: [] };
      const aPull = {
        ...row,
        id: "pr_one",
        state: "open",
        draft: false,
        sourceBranch: "fix",
        targetBranch: "main",
        headOid: SHA,
        version: 1,
      };
      if (path === "") return { name: "app", defaultBranch: "main" };
      if (path === "/issues/") return { items: [{ ...anIssue, number: 8 }], next: null };
      if (path === "/pulls") return { items: [{ ...aPull, number: 8 }], next: null };
      const issue = /^\/issues\/(\d+)$/u.exec(path);
      if (issue) return { ...anIssue, number: Number(issue[1]) };
      const pull = /^\/pulls\/(\d+)$/u.exec(path);
      if (pull)
        return {
          ...aPull,
          number: Number(pull[1]),
          mergedAt: null,
          sourceRepo: null,
          capabilities: { comment: true, review: true, merge: true, edit: true, moderate: true },
        };
      if (path.endsWith("/status"))
        return {
          merge: { conflicts: "none", fastForward: null, strategies: [] },
          checks: { pending: 0, failing: 0, total: 0 },
        };
      return /\/(?:comments\/|checks|reviewers|labels|changes)$/u.test(path) ? none : undefined;
    },
  },
] as const;
export type Host = (typeof HOSTS)[number];

/** What a host answers for a path below its API: a redirect where the item is elsewhere now. */
export interface Answer {
  readonly status: number;
  readonly location?: string;
  readonly body?: object;
}

/**
 * `host`'s API, with `movedTo` saying where a path below `me/app` is now, or null where it stayed.
 */
export const answers =
  (host: Host, movedTo: (below: string) => string | null) =>
  (path: string): Answer => {
    const asked = path.slice(host.api.length);
    const old = /^\/repos\/me\/app(\/.*|)$/u.exec(asked);
    const now = old === null ? null : movedTo(old[1] ?? "");
    if (now !== null) return { status: 301, location: `${host.api}${now}` };
    if (asked === "/user") return { status: 200, body: { username: "alice" } };
    if (asked === "/auth/principal")
      return { status: 200, body: { actorId: "act_one", handle: "alice" } };
    const below =
      /^\/repos(?:itories)?\/(?:\d+(?=\/(?:issues|pulls)\/)|[^/]+\/[^/]+)(\/.*|)$/u.exec(asked);
    const body = below === null ? undefined : host.answer(below[1] ?? "");
    return body === undefined ? { status: 404, body: {} } : { status: 200, body };
  };

/** A client that asks `answer`, with no network. */
export const clientOf = (answer: (path: string, method: string) => Answer) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const { status, location, body } = answer(new URL(request.url).pathname, request.method);
        return HttpClientResponse.fromWeb(
          request,
          Response.json(body ?? {}, {
            status,
            headers: location === undefined ? {} : { location },
          }),
        );
      }),
    ),
  );

export const projectId = ProjectId.make("project-1");

/** The forge of a project on `me/app`, through `host`'s own driver and the services above it. */
export const hostedForge = Effect.fnUntraced(function* (
  host: Host,
  client: Layer.Layer<HttpClient.HttpClient>,
  /** The repositories of other projects, listed before it. */
  others: ReadonlyArray<string> = [],
) {
  const projectOf = (id: ProjectId, repository: string): OrchestrationProjectShell => ({
    id,
    title: "app",
    workspaceRoot: `/home/${repository}`,
    repositoryIdentity: {
      canonicalKey: `${host.host}/${repository}`,
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: `https://${host.host}/${repository}.git`,
      },
      provider: SourceControlProviderKind.make(host.kind),
      displayName: repository,
    },
    defaultModelSelection: null,
    scripts: [],
    createdAt: AT,
    updatedAt: AT,
  });
  const project = projectOf(projectId, "me/app");
  const driver = host.kind === "gitcafe" ? gitCafe : tanStackSource;
  const outside = Layer.mergeAll(
    TestSourceControlHost.layer(),
    SourceControlRateLimit.layer,
    FeatureFlags.layerTest(),
    NodeCrypto.layer,
    NodeServices.layer,
    Layer.succeed(HostProcess.Environment, { CAFE_TOKEN: "token", SRC_TOKEN: "token" }),
    Layer.succeed(HostProcess.WorkingDirectory, "/server"),
    client,
  );
  const instance = yield* driver.make.pipe(Effect.provide(yield* Layer.build(outside)));
  const services = Layer.mergeAll(IssueService.layer, PullRequestService.layer).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        NodeCrypto.layer,
        SourceControlRateLimit.layer,
        Layer.succeed(
          IssueTrackerRegistry.IssueTrackerRegistry,
          IssueTrackerRegistry.fromTrackers([instance.issues!]),
        ),
        Layer.succeed(
          PullRequestProviderRegistry.PullRequestProviderRegistry,
          PullRequestProviderRegistry.fromProviders([instance.pullRequests!]),
        ),
        Layer.mock(IssueTrackerBindings.IssueTrackerBindingsRepository)({
          list: () => Effect.succeed(new Map()),
        }),
        Layer.mock(ServerSettingsService.ServerSettingsService)({
          getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
        }),
        Layer.mock(SourceControlProviderRegistry.SourceControlProviderRegistry)({
          resolveLink: () => Effect.undefined,
          get: () => Effect.succeed(instance.sourceControl),
        }),
        Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({
          resolve: () => Effect.succeed(null),
        }),
        Layer.mock(ProjectService.ProjectService)({
          listShells: () =>
            Effect.succeed([
              ...others.map((name) => projectOf(ProjectId.make(`project-${name}`), name)),
              project,
            ]),
          getShell: () => Effect.succeedSome(project),
          getByWorkspaceRoot: () => Effect.succeedNone,
          topologyRevision: Effect.succeed(0),
        }),
        PullRequestFilesViewed.layer.pipe(Layer.provide(SqlitePersistence.layerMemory)),
        Layer.effect(PullRequestReadCache.PullRequestReadCache, PullRequestReadCache.make).pipe(
          Layer.provide(KeyValueStore.layerMemory),
          Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  );
  const context = yield* Layer.build(WorkflowForge.layer.pipe(Layer.provide(services)));
  return {
    forge: yield* Effect.provideContext(WorkflowForge.WorkflowForge, context),
    sourceControl: instance.sourceControl,
  };
});
