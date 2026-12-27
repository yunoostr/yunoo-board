import { assert, it } from "@effect/vitest";
import {
  type IssueListProjectError,
  IssueTrackerKind,
  ProjectId,
  PullRequestUnavailableError,
  SourceControlProviderKind,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as IssueService from "../issue/IssueService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { StepReferences } from "./runReferences.ts";
import * as WorkflowForge from "./WorkflowForge.ts";
import type { ReferenceInput } from "./WorkflowStore.ts";

const projectId = ProjectId.make("project-1");
const forge = WorkflowForge.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(IssueService.IssueService)({ comment: () => Effect.void }),
      Layer.mock(PullRequestService.PullRequestService)({
        ownRepository: (_projectId, host, repository) =>
          Effect.succeed(
            host === "github.com" && repository.toLowerCase() === "me/app" ? "Me/App" : null,
          ),
        runAction: () => Effect.void as never,
        detail: () =>
          Effect.succeed({
            projectId,
            repository: "Me/App",
            number: 7,
            title: "Minutes wrap at the hour",
            url: "https://github.com/Me/App/pull/7",
            state: "merged",
          } as never),
        activity: () => Effect.succeed({ comments: [] } as never),
      }),
      Layer.mock(ProjectService.ProjectService)({
        getByWorkspaceRoot: () => Effect.succeedSome({ id: projectId } as never),
      }),
    ),
  ),
);

it.effect("what a step does through the forge is kept against it, one key per thing", () =>
  Effect.gen(function* () {
    const { issues, pullRequests } = yield* WorkflowForge.WorkflowForge;
    const noted: Array<ReferenceInput> = [];
    const inStep = Context.make(StepReferences, {
      note: (reference) => Effect.sync(() => void noted.push(reference)),
    });
    const issue = {
      projectId,
      tracker: IssueTrackerKind.make("github"),
      host: "github.com",
      scope: "me/app",
      key: "3",
    };
    yield* Effect.provideContext(
      Effect.all([
        // By its address, then as a listing names it: the same pull request either way.
        pullRequests.act(
          { project: "/home/me/app", url: "https://github.com/Me/App/pull/7" },
          "merge",
        ),
        pullRequests.read({ projectId, host: "github.com", repository: "me/app", number: 7 }),
        issues.comment(issue, "Looking at it."),
      ]),
      inStep,
    );
    // Outside a step nothing is kept.
    yield* issues.comment(issue, "Again.");
    assert.deepStrictEqual(
      noted.map(({ kind, key, title, state }) => ({ kind, key, title, state })),
      [
        { kind: "pullRequest", key: noted[1]!.key, title: "", state: undefined },
        {
          kind: "pullRequest",
          key: '["github.com","me/app",7]',
          title: "Minutes wrap at the hour",
          state: "merged",
        },
        { kind: "issue", key: '["github","github.com","me/app","3"]', title: "", state: undefined },
      ],
    );
    assert.deepStrictEqual(noted[1]!.address, {
      projectId,
      host: "github.com",
      repository: "me/app",
      number: 7,
    });
  }).pipe(Effect.provide(forge)),
);

it.effect("keeps a pull request a step only read the comments of, with its title", () =>
  Effect.gen(function* () {
    const { pullRequests } = yield* WorkflowForge.WorkflowForge;
    const noted: Array<ReferenceInput> = [];
    yield* pullRequests
      .comments({ project: "/home/me/app", url: "https://github.com/Me/App/pull/7" })
      .pipe(
        Effect.provideService(StepReferences, {
          note: (reference) => Effect.sync(() => void noted.push(reference)),
        }),
      );
    assert.deepStrictEqual(
      noted.map(({ key, title }) => ({ key, title })),
      [{ key: '["github.com","me/app",7]', title: "Minutes wrap at the hour" }],
    );
  }).pipe(Effect.provide(forge)),
);

it.effect("acts on a pull request named by its address only in a repository of the project", () =>
  Effect.gen(function* () {
    const { pullRequests } = yield* WorkflowForge.WorkflowForge;
    const refused = yield* Effect.flip(
      pullRequests.act(
        { project: "/home/me/app", url: "https://github.com/Someone/Else/pull/7" },
        "merge",
      ),
    );
    assert.include(refused.reason, "is not in a repository of the project");
  }).pipe(Effect.provide(forge)),
);

it.effect(
  "a reading held to the project knows its own pull requests however they are written",
  () =>
    Effect.gen(function* () {
      const service = yield* WorkflowForge.WorkflowForge;
      const { pullRequests } = WorkflowForge.readingOwn(service);
      const read = (url: string) => pullRequests.read({ project: "/home/me/app", url });
      // The host writes the same address in its own case: it is still the project's.
      assert.strictEqual((yield* read("https://github.com/me/app/pull/7/files")).number, 7);
      const owns = (url: string) => service.pullRequests.owns({ project: "/home/me/app", url });
      assert.isTrue(yield* owns("https://github.com/Me/App/pull/7"));
      assert.isFalse(yield* owns("https://github.com/someone/else/pull/7"));
      assert.isFalse(yield* owns("https://github.com/me/app"));
    }).pipe(Effect.provide(forge)),
);

it.effect("says what a workflow made, where something keeps it", () =>
  Effect.gen(function* () {
    const made: Array<string> = [];
    const keeping = WorkflowForge.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(IssueService.IssueService)({
            projectScope: () =>
              Effect.succeed({
                projectId,
                tracker: IssueTrackerKind.make("linear"),
                host: "linear.app",
                scope: "VEL",
              }),
            create: () =>
              Effect.succeed({
                key: "VEL-9",
                displayKey: "VEL-9",
                url: "https://linear.app/acme/issue/VEL-9",
              }),
          }),
          Layer.mock(PullRequestService.PullRequestService)({}),
          Layer.mock(ProjectService.ProjectService)({}),
          Layer.succeed(WorkflowForge.WorkflowCreations, {
            made: (url) => Effect.sync(() => void made.push(url)),
          }),
        ),
      ),
    );
    const { issues } = yield* Effect.provide(WorkflowForge.WorkflowForge, keeping);
    yield* issues.create({ project: "project-1", title: "Suivi" });
    assert.deepStrictEqual(made, ["https://linear.app/acme/issue/VEL-9"]);
  }),
);

const placeOf = (tracker: "github" | "linear") =>
  tracker === "github"
    ? { host: "github.com", scope: "Me/app" }
    : { host: "linear.app", scope: "VEL" };
const listing = (
  errors: ReadonlyArray<"github" | "linear">,
  reason:
    | IssueListProjectError["reason"]
    | Record<"github" | "linear", IssueListProjectError["reason"]> = "unauthenticated",
  /** The services with issues; another there has none in Yunoo. */
  read: ReadonlyArray<"github" | "linear"> = ["github", "linear"],
) =>
  WorkflowForge.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(IssueService.IssueService)({
          list: () =>
            Effect.succeed({
              viewers: {},
              trackers: (["github", "linear"] as const).map((tracker) => ({
                tracker: IssueTrackerKind.make(tracker),
                host: tracker === "github" ? "github.com" : "linear.app",
                projectCount: 1,
                capabilities: null,
                configured: true,
                detail: null,
              })),
              entries: [],
              errors: errors.map((tracker) => ({
                projectId,
                projectTitle: "app",
                message: `${tracker} authentication is unavailable.`,
                reason: typeof reason === "string" ? reason : reason[tracker],
                tracker: IssueTrackerKind.make(tracker),
                ...placeOf(tracker),
              })),
              nextCursors: {},
              scopes: read.map((tracker) => ({
                tracker,
                ...placeOf(tracker),
              })),
            } as never),
        }),
        Layer.mock(PullRequestService.PullRequestService)({}),
        Layer.mock(ProjectService.ProjectService)({
          getByWorkspaceRoot: () => Effect.succeedSome({ id: projectId } as never),
        }),
      ),
    ),
  );

it.effect("lists none where one tracker answered none, though another could not be read", () =>
  Effect.gen(function* () {
    const { issues } = yield* WorkflowForge.WorkflowForge;
    const query = { project: "/home/me/app", labels: ["essai"] };
    assert.deepStrictEqual(yield* issues.list(query), []);
    // Never signed in, not down: it holds nothing back.
    assert.deepStrictEqual(yield* issues.sourcePage(query), [
      { key: "github.com me/app", name: "github", state: "unconnected", entries: [] },
      { key: "linear.app vel", name: "linear", state: "read", entries: [] },
    ]);
  }).pipe(Effect.provide(listing(["github"]))),
);

it.effect.each(["rate-limited", "failed"] as const)(
  "names a tracker that is down while another answered (%s)",
  (reason) =>
    Effect.gen(function* () {
      const { issues } = yield* WorkflowForge.WorkflowForge;
      const sources = yield* issues.sourcePage({ project: "/home/me/app" });
      assert.deepStrictEqual(
        sources.map(({ name, state, asksToWait }) => [name, state, asksToWait]),
        [
          ["github", "down", reason === "rate-limited" ? true : undefined],
          ["linear", "read", undefined],
        ],
      );
    }).pipe(Effect.provide(listing(["github"], reason))),
);

it.effect("tells a tracker that does not find its scope from one with no account", () =>
  Effect.gen(function* () {
    const { issues } = yield* WorkflowForge.WorkflowForge;
    assert.deepStrictEqual(yield* issues.sourcePage({ project: "/home/me/app" }), [
      {
        key: "github.com me/app",
        name: "github",
        state: "unconnected",
        isMissing: true,
        entries: [],
      },
      { key: "linear.app vel", name: "linear", state: "read", entries: [] },
    ]);
  }).pipe(Effect.provide(listing(["github"], "not-found"))),
);

it.effect.each([
  { linear: "unauthenticated", unread: ["github", "linear"] },
  // Down, it comes back by itself.
  { linear: "failed", unread: undefined },
] as const)("names what the owner has to act on, when that is all there is ($linear)", (each) =>
  Effect.gen(function* () {
    const { issues } = yield* WorkflowForge.WorkflowForge;
    const failed = yield* Effect.flip(issues.sourcePage({ project: "/home/me/app" }));
    assert.deepStrictEqual(failed.unread, each.unread);
  }).pipe(
    Effect.provide(listing(["github", "linear"], { github: "missing-tool", linear: each.linear })),
  ),
);

it.effect("fails where all that holds issues has no account, whatever else is there", () =>
  Effect.gen(function* () {
    const { issues } = yield* WorkflowForge.WorkflowForge;
    const query = { project: "/home/me/app" };
    const failed = yield* Effect.flip(issues.sourcePage(query));
    assert.deepStrictEqual(failed.unread, ["linear"]);
    assert.deepStrictEqual([failed.trouble, failed.service], ["disconnected", "linear"]);
    assert.isTrue(failed.isLost);
    assert.deepStrictEqual(yield* issues.list(query), []);
  }).pipe(Effect.provide(listing(["linear"], "unauthenticated", ["linear"]))),
);

it.effect("fails a listing where no tracker answered", () =>
  Effect.gen(function* () {
    const { issues } = yield* WorkflowForge.WorkflowForge;
    const failed = yield* Effect.flip(issues.sourcePage({ project: "/home/me/app" }));
    assert.strictEqual(failed.trouble, "disconnected");
  }).pipe(Effect.provide(listing(["github", "linear"]))),
);

it.effect("says the tool a tracker is read through is missing, not that it is disconnected", () =>
  Effect.gen(function* () {
    const { issues } = yield* WorkflowForge.WorkflowForge;
    const failed = yield* Effect.flip(issues.sourcePage({ project: "/home/me/app" }));
    assert.strictEqual(failed.trouble, "missingTool");
    assert.strictEqual(failed.service, "github");
  }).pipe(Effect.provide(listing(["github", "linear"], "missing-tool"))),
);

it.effect.each([
  { linear: "failed", trouble: "unavailable" },
  { linear: "rate-limited", trouble: "waiting" },
  { linear: "unauthenticated", trouble: "disconnected" },
] as const)("tells the tracker that is $linear before one whose tool is missing", (told) =>
  Effect.gen(function* () {
    const { issues } = yield* WorkflowForge.WorkflowForge;
    const failed = yield* Effect.flip(issues.sourcePage({ project: "/home/me/app" }));
    assert.strictEqual(failed.service, "linear");
    assert.strictEqual(failed.trouble, told.trouble);
    assert.isTrue(failed.isLost);
  }).pipe(
    Effect.provide(listing(["github", "linear"], { github: "missing-tool", linear: told.linear })),
  ),
);

it.effect.each([
  { reason: "cli-unauthenticated", trouble: "disconnected" },
  { reason: "cli-missing", trouble: "missingTool" },
] as const)("says why a host cannot be read, and which one ($reason)", ({ reason, trouble }) =>
  Effect.gen(function* () {
    const { pullRequests } = yield* WorkflowForge.WorkflowForge;
    const failed = yield* Effect.flip(pullRequests.sourcePage({ project: "/home/me/app" }));
    assert.strictEqual(failed.trouble, trouble);
    assert.strictEqual(failed.service, "github");
  }).pipe(
    Effect.provide(
      WorkflowForge.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(IssueService.IssueService)({}),
            Layer.mock(PullRequestService.PullRequestService)({
              list: () =>
                Effect.fail(
                  new PullRequestUnavailableError({
                    reason,
                    provider: SourceControlProviderKind.make("github"),
                  }),
                ),
            }),
            Layer.mock(ProjectService.ProjectService)({
              getByWorkspaceRoot: () => Effect.succeedSome({ id: projectId } as never),
            }),
          ),
        ),
      ),
    ),
  ),
);

it.effect("says which repository of a project was not read, though the other has none", () =>
  Effect.gen(function* () {
    const { pullRequests } = yield* WorkflowForge.WorkflowForge;
    const query = { project: "/home/me/app", sort: "created" } as const;
    assert.deepStrictEqual(yield* pullRequests.sourcePage(query), [
      { key: "github.com me/app", name: "Me/app", state: "read", entries: [] },
      { key: "github.com me/api", name: "Me/api", state: "down", entries: [] },
    ]);
    // A step that lists them has nothing to go on: it fails, as before.
    const failed = yield* Effect.flip(pullRequests.list(query));
    assert.strictEqual(failed.trouble, "unavailable");
  }).pipe(
    Effect.provide(
      WorkflowForge.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(IssueService.IssueService)({}),
            Layer.mock(PullRequestService.PullRequestService)({
              list: () =>
                Effect.succeed({
                  viewers: {},
                  providers: [],
                  entries: [],
                  repositories: ["Me/app", "Me/api"].map((repository) => ({
                    host: "github.com",
                    repository,
                  })),
                  errors: [
                    {
                      projectId,
                      projectTitle: "app",
                      message: "Me/api could not be read.",
                      host: "github.com",
                      repository: "Me/api",
                    },
                  ],
                  truncated: false,
                  nextCursors: {},
                }),
            }),
            Layer.mock(ProjectService.ProjectService)({
              getByWorkspaceRoot: () => Effect.succeedSome({ id: projectId } as never),
            }),
          ),
        ),
      ),
    ),
  ),
);

it.effect("reads an issue or a pull request anew when asked, past the copy held", () => {
  const asked: Array<string> = [];
  const url = "https://github.com/me/app/pull/7";
  const layer = WorkflowForge.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(IssueService.IssueService)({
          detail: (input) =>
            Effect.sync(() => {
              asked.push(input.refresh === true ? "issue anew" : "issue");
              return { title: "", url: "", state: { category: "started" } } as never;
            }),
        }),
        Layer.mock(PullRequestService.PullRequestService)({
          ownRepository: () => Effect.succeed("me/app"),
          invalidate: ({ reference }) =>
            Effect.sync(() => void asked.push(`forget ${reference?.number}`)),
          detail: () =>
            Effect.sync(() => {
              asked.push("pull request");
              return { projectId, repository: "me/app", number: 7, title: "", url } as never;
            }),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getByWorkspaceRoot: () => Effect.succeedSome({ id: projectId } as never),
        }),
      ),
    ),
  );
  return Effect.gen(function* () {
    const { issues, pullRequests } = yield* WorkflowForge.WorkflowForge;
    const issue = {
      projectId,
      tracker: IssueTrackerKind.make("github"),
      host: "github.com",
      scope: "me/app",
      key: "3",
    };
    const pullRequest = { project: "/home/me/app", url };
    yield* issues.read(issue);
    yield* issues.read(issue, { anew: true });
    yield* pullRequests.read(pullRequest);
    yield* pullRequests.read(pullRequest, { anew: true });
    assert.deepStrictEqual(asked, [
      "issue",
      "issue anew",
      "pull request",
      "forget 7",
      "pull request",
    ]);
  }).pipe(Effect.provide(layer));
});
