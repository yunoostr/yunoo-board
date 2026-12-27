import { VcsProcessExitError } from "@yunoo/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestSourceControlHost from "@yunoo/source-control-testing/TestSourceControlHost";

import * as GitLabCli from "./GitLabCli.ts";
import * as GitLabIssueTracker from "./GitLabIssueTracker.ts";
import * as GitLabPullRequestCli from "./GitLabPullRequestCli.ts";
import * as GitLabPullRequestProvider from "./GitLabPullRequestProvider.ts";

type Answer = { readonly stdout: string } | { readonly stderr: string };

/** glab printing what `answer` gives for its arguments, a failure as the server would class it. */
const glab = (answer: (args: ReadonlyArray<string>) => Answer) =>
  GitLabCli.layer.pipe(
    Layer.provide(
      TestSourceControlHost.layer({
        process: {
          run: (input) => {
            const given = answer(input.args);
            return "stdout" in given
              ? // Later than any refusal asked for beside it.
                Effect.yieldNow.pipe(
                  Effect.repeat({ times: 50 }),
                  Effect.as(TestSourceControlHost.processOutput(given.stdout)),
                )
              : Effect.fail(
                  new VcsProcessExitError({
                    operation: input.operation,
                    command: input.command,
                    cwd: input.cwd,
                    exitCode: 1,
                    detail: input.notFoundDetail ?? "",
                    failureKind: input.classifyFailure?.(given.stderr) ?? "command-failed",
                  }),
                );
          },
        },
      }),
    ),
    Layer.provide(FileSystem.layerNoop({})),
  );

const mergeRequests = (answer: (args: ReadonlyArray<string>) => Answer) =>
  GitLabPullRequestProvider.make.pipe(
    Effect.provide(GitLabPullRequestCli.layer.pipe(Layer.provide(glab(answer)))),
  );
const issues = (answer: (args: ReadonlyArray<string>) => Answer) =>
  GitLabIssueTracker.make.pipe(Effect.provide(glab(answer)));

const at = { cwd: "/w", host: "gitlab.example.test" };
const mergeRequest = { ...at, repository: "acme/web", number: 404 };
const issue = { ...at, scope: "acme/web", key: "404" };

const GONE = "glab: 404 Not found (HTTP 404)\n";
const OTHER_ANSWERS = [
  { name: "a web page in its place", stderr: "glab: HTTP 404\n", reason: "failed" },
  { name: "a gateway's own 404", stderr: "glab: 404 page not found (HTTP 404)\n" },
  { name: "a project it does not show", stderr: "glab: 404 Project Not Found (HTTP 404)\n" },
  { name: "an outage", stderr: "glab: 502 Bad Gateway (HTTP 502)\n" },
  { name: "a refused access", stderr: "glab: 403 Forbidden (HTTP 403)\n" },
  {
    name: "a host that does not resolve",
    stderr: "Get https://gitlab.example.test/api/v4/merge_requests/404: host not found\n",
  },
  {
    name: "an expired login",
    stderr: "oauth2: invalid_grant: not found\n",
    reason: "unauthenticated",
  },
];

describe("a missing GitLab merge request", () => {
  it.effect.each([
    { name: "GitLab's own words", stderr: GONE, reason: "not-found" },
    ...OTHER_ANSWERS,
  ])("is said to be missing only when GitLab says so: $name", ({ stderr, reason = "failed" }) =>
    Effect.gen(function* () {
      const provider = yield* mergeRequests(() => ({ stderr }));
      for (const call of [
        provider.getChangeRequest(mergeRequest),
        provider.comment({ ...mergeRequest, body: "Hello" }),
        provider.setLabels!({ ...mergeRequest, labels: ["bug"], applied: false }),
        provider.runAction({ ...mergeRequest, action: "merge", mergeMethod: "squash" }),
      ]) {
        expect(yield* Effect.flip(call)).toMatchObject({ reason });
      }
    }),
  );

  // `glab mr` prints this for every 404, whoever answered.
  const refused = { stderr: "404 Not Found\n" };
  it.effect.each([
    { name: "GitLab says it is gone", read: { stderr: GONE }, reason: "not-found" },
    { name: "a page answers", read: { stderr: "glab: HTTP 404\n" }, reason: "failed" },
    { name: "it is there", read: { stdout: "{}" }, reason: "failed" },
  ])("is looked for when closing it finds nothing: $name", ({ read, reason }) =>
    Effect.gen(function* () {
      const provider = yield* mergeRequests((args) => (args[0] === "mr" ? refused : read));
      const error = yield* Effect.flip(provider.runAction({ ...mergeRequest, action: "close" }));
      expect(error).toMatchObject({ reason });
    }),
  );
});

describe("a missing GitLab issue", () => {
  it.effect("is said to be missing whichever of its reads fails first", () =>
    Effect.gen(function* () {
      // GitLab lists no such issue, and answers 404 for what is below it.
      const tracker = yield* issues((args) =>
        args[1]?.includes("iids[]=") === true
          ? { stdout: "[]" }
          : { stderr: "glab: 404 Issue Not Found (HTTP 404)\n" },
      );
      expect(yield* Effect.flip(tracker.getIssue(issue))).toMatchObject({ reason: "not-found" });
    }),
  );

  it.effect("is not missing when only what is below it cannot be read", () =>
    Effect.gen(function* () {
      const tracker = yield* issues((args) =>
        args[1]?.includes("iids[]=") === true
          ? {
              stdout: JSON.stringify([
                {
                  iid: 404,
                  title: "Focus",
                  web_url: "https://gitlab.example.test/acme/web/-/issues/404",
                  state: "opened",
                  created_at: "2026-07-01T00:00:00Z",
                  updated_at: "2026-07-01T00:00:00Z",
                },
              ]),
            }
          : { stderr: "glab: 404 Issue Not Found (HTTP 404)\n" },
      );
      const error = yield* Effect.flip(tracker.getIssue(issue));
      expect(error).toMatchObject({ reason: "failed", cause: { _tag: "GitLabCliCommandError" } });
    }),
  );

  it.effect.each([
    { name: "GitLab's own words", stderr: GONE, reason: "not-found" },
    {
      name: "the words for a note",
      stderr: "glab: 404 Issue Not Found (HTTP 404)\n",
      reason: "not-found",
    },
    ...OTHER_ANSWERS,
  ])(
    "is said to be missing to a write only when GitLab says so: $name",
    ({ stderr, reason = "failed" }) =>
      Effect.gen(function* () {
        const tracker = yield* issues(() => ({ stderr }));
        for (const call of [
          tracker.comment!({ ...issue, body: "Hello" }),
          tracker.setState!({ ...issue, state: "Closed" }),
          tracker.update!({ ...issue, title: "New" }),
        ]) {
          expect(yield* Effect.flip(call)).toMatchObject({ reason });
        }
      }),
  );
});
