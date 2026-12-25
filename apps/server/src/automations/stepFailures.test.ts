import { assert, it } from "@effect/vitest";
import {
  type AutomationStep,
  AutomationStorageError,
  IssueOperationError,
  IssueTrackerKind,
  IssueUnavailableError,
  PullRequestOperationError,
  PullRequestUnavailableError,
  SourceControlProviderKind,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import { explained, stepFailure } from "./stepFailures.ts";

const step: AutomationStep = {
  id: "ask",
  title: "",
  type: "issue",
  action: "comment",
  project: "project-1",
  issue: [],
  body: [],
};

const github = SourceControlProviderKind.make("github");
const linear = IssueTrackerKind.make("linear");
const forge = (fields: Omit<ConstructorParameters<typeof WorkflowForgeError>[0], "reason">) =>
  new WorkflowForgeError({ reason: "Said by the service.", ...fields });
const issue = (reason?: "not-found" | "read-only" | "rate-limited") =>
  forge({
    cause: new IssueOperationError({
      operation: "comment",
      detail: "no",
      ...(reason === undefined ? {} : { reason }),
    }),
  });

it.effect.each([
  ["waiting", forge({ trouble: "waiting", service: "linear" }), "linear"],
  [
    "missingTool",
    forge({ cause: new IssueUnavailableError({ reason: "tool-missing", tracker: linear }) }),
    "linear",
  ],
  [
    "disconnected",
    forge({ cause: new IssueUnavailableError({ reason: "unauthenticated", tracker: linear }) }),
    "linear",
  ],
  [
    "notConnected",
    forge({ cause: new IssueUnavailableError({ reason: "tracker-unsupported" }) }),
    undefined,
  ],
  [
    "disconnected",
    forge({
      cause: new PullRequestUnavailableError({ reason: "cli-unauthenticated", provider: github }),
    }),
    "github",
  ],
  ["missingItem", issue("not-found"), undefined],
  ["readOnly", issue("read-only"), undefined],
  ["waiting", issue("rate-limited"), undefined],
  ["failed", issue(), undefined],
  [
    "newCommits",
    forge({
      cause: new PullRequestOperationError({
        operation: "merge",
        detail: "no",
        reason: "head-moved",
      }),
    }),
    undefined,
  ],
  ["failed", new AutomationStorageError({ operation: "write", cause: "disk" }), undefined],
] as const)("a step says %s", ([code, error, service]) =>
  Effect.gen(function* () {
    const told = yield* Effect.flip(explained(step, () => "Bonjour")(Effect.fail(error)));
    assert.strictEqual(told.failure.code, code);
    assert.strictEqual(told.failure.service, service);
    assert.strictEqual(told.failure.project, "project-1");
    assert.strictEqual(told.failure.writes, "Bonjour");
    // Only a person can connect an account or install a tool: nothing else holds the run's tries.
    const held = code === "disconnected" || code === "missingTool";
    assert.strictEqual(told.held, held ? true : undefined);
  }),
);

it.effect("a step that knows its cause keeps it, and one that writes nothing says no text", () =>
  Effect.gen(function* () {
    const cause = stepFailure("The state is gone.", { code: "missingState", name: "Triage" });
    const told = yield* Effect.flip(explained(step, () => " ")(Effect.fail(cause)));
    assert.strictEqual(told.reason, "The state is gone.");
    assert.deepStrictEqual(told.failure, {
      project: "project-1",
      code: "missingState",
      name: "Triage",
    });
  }),
);
