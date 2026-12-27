// @effect-diagnostics nodeBuiltinImport:off
import * as NodeHttp from "node:http";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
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
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as KeyValueStore from "effect/persistence/KeyValueStore";

import * as IssueService from "../issue/IssueService.ts";
import * as IssueTrackerRegistry from "../issue/IssueTrackerRegistry.ts";
import * as IssueTrackerBindings from "../persistence/IssueTrackerBindings.ts";
import * as PullRequestFilesViewed from "../persistence/PullRequestFilesViewed.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as PullRequestProviderRegistry from "../pullRequest/PullRequestProviderRegistry.ts";
import * as PullRequestReadCache from "../pullRequest/PullRequestReadCache.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as WorkflowForge from "./WorkflowForge.ts";

const TITLE = "Payroll";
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

const HOSTS = [
  {
    kind: "tanstack-source",
    host: "source.tanstack.com",
    api: "/api/v1",
    address: { issues: "/@me/app/issues/", pulls: "/@me/app/pull/" },
    /** What it answers for a path below a repository. */
    answer: (path: string): object | undefined => {
      const row = { title: TITLE, state: "open", author: "alice", createdAt: 1_000, body: TITLE };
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
      const issue = /^\/issues\/(\d+)$/u.exec(path);
      if (issue)
        return { ...row, number: Number(issue[1]), stateType: "open", labels: [], assignees: [] };
      const pull = /^\/pulls\/(\d+)$/u.exec(path);
      if (pull)
        return {
          ...row,
          id: "pr_one",
          number: Number(pull[1]),
          state: "open",
          draft: false,
          sourceBranch: "fix",
          targetBranch: "main",
          headOid: SHA,
          version: 1,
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
type Host = (typeof HOSTS)[number];

/** `host`'s API on a local port, where the item 8 of `me/app` is now at `movedTo`. */
const serve = (host: Host, movedTo: string | null) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ readonly origin: string; readonly server: NodeHttp.Server }>((resolve) => {
          const server = NodeHttp.createServer((request, response) => {
            const path = new URL(request.url ?? "/", "http://localhost").pathname;
            const moved = new RegExp(`^${host.api}/repos/me/app/(?:issues|pulls)/8(/.*)?$`, "u");
            const old = movedTo === null ? null : moved.exec(path);
            if (old !== null) {
              response.writeHead(301, { location: `${host.api}${movedTo}${old[1] ?? ""}` });
              return response.end();
            }
            const below =
              /^\/repos(?:itories)?\/(?:[^/]+\/[^/]+|\d+)(\/(?:issues|pulls|commits)\/.*)$/u;
            const body = host.answer(below.exec(path.slice(host.api.length))?.[1] ?? "");
            response.writeHead(body === undefined ? 404 : 200, {
              "content-type": "application/json",
            });
            response.end(JSON.stringify(body ?? {}));
          });
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address !== null ? address.port : 0;
            resolve({ origin: `http://127.0.0.1:${port}`, server });
          });
        }),
    ),
    ({ server }) =>
      Effect.sync(() => {
        server.close();
        server.closeAllConnections();
      }),
  );

const projectId = ProjectId.make("project-1");

/** The forge a bot reads with, through `host`'s own driver and the services above it. */
const readingOwn = Effect.fnUntraced(function* (host: Host, movedTo: string | null) {
  const { origin } = yield* serve(host, movedTo);
  const project: OrchestrationProjectShell = {
    id: projectId,
    title: "app",
    workspaceRoot: "/home/me/app",
    repositoryIdentity: {
      canonicalKey: `${host.host}/me/app`,
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: `https://${host.host}/me/app.git`,
      },
      provider: SourceControlProviderKind.make(host.kind),
      displayName: "me/app",
    },
    defaultModelSelection: null,
    scripts: [],
    createdAt: AT,
    updatedAt: AT,
  };
  const driver = host.kind === "gitcafe" ? gitCafe : tanStackSource;
  const outside = Layer.mergeAll(
    TestSourceControlHost.layer(),
    SourceControlRateLimit.layer,
    FeatureFlags.layerTest(),
    NodeCrypto.layer,
    NodeServices.layer,
    Layer.succeed(HostProcess.Environment, { CAFE_TOKEN: "token", SRC_TOKEN: "token" }),
    Layer.succeed(HostProcess.WorkingDirectory, "/server"),
    Layer.effect(
      HttpClient.HttpClient,
      Effect.map(
        HttpClient.HttpClient,
        HttpClient.mapRequest((request) =>
          HttpClientRequest.setUrl(request, request.url.replace(`https://${host.host}`, origin)),
        ),
      ),
    ).pipe(Layer.provide(FetchHttpClient.layer)),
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
          listShells: () => Effect.succeed([project]),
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
  return yield* Effect.map(WorkflowForge.WorkflowForge, WorkflowForge.readingOwn).pipe(
    Effect.provideContext(context),
  );
});

const CASES = HOSTS.flatMap((host) =>
  (["issues", "pulls"] as const).map((what) => ({ host, what, name: `${host.kind} ${what}` })),
);

/** What a bot is shown of the item 8, or why it is not. */
const read = Effect.fnUntraced(function* (
  { host, what }: (typeof CASES)[number],
  movedTo: string | null,
) {
  const { issues, pullRequests } = yield* readingOwn(host, movedTo);
  const address = { project: projectId, url: `https://${host.host}${host.address[what]}8` };
  const shown: Effect.Effect<
    { readonly title: string; readonly url: string },
    WorkflowForge.WorkflowForgeError
  > = what === "issues" ? issues.read(address) : pullRequests.read(address);
  return yield* shown.pipe(
    Effect.map(({ title, url }) => ({ title, url, refused: null })),
    Effect.catch((error) => Effect.succeed({ title: null, url: null, refused: error.reason })),
  );
});

it.effect.each(CASES)("shows a bot an item of the project: $name", (item) =>
  Effect.gen(function* () {
    const url = `https://${item.host.host}${item.host.address[item.what]}8`;
    assert.deepStrictEqual(yield* read(item, null), { title: TITLE, url, refused: null });
  }),
);

it.effect.each(CASES)("still shows one renumbered in its own repository: $name", (item) =>
  Effect.gen(function* () {
    const url = `https://${item.host.host}${item.host.address[item.what]}9`;
    assert.deepStrictEqual(yield* read(item, `/repos/me/app/${item.what}/9`), {
      title: TITLE,
      url,
      refused: null,
    });
  }),
);

it.effect.each(CASES)("does not show one its host moved to another repository: $name", (item) =>
  Effect.gen(function* () {
    const { title, refused } = yield* read(item, `/repos/private/vault/${item.what}/3`);
    assert.isNull(title);
    assert.include(refused, "is not in ");
    assert.notInclude(refused, "vault");
  }),
);

it.effect.each(CASES)("does not show one whose new address says no repository: $name", (item) =>
  Effect.gen(function* () {
    const { title, refused } = yield* read(item, `/repositories/12/${item.what}/3`);
    assert.isNull(title);
    assert.include(refused, "Could not read");
  }),
);
