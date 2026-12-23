import { assert, it } from "@effect/vitest";
import { IssueTrackerKind, ProjectId } from "@yunoo/contracts";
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
        ownsRepository: (_projectId, host, repository) =>
          Effect.succeed(host === "github.com" && repository.toLowerCase() === "me/app"),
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
