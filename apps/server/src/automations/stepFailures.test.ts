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

import { IssueTrackerError } from "@yunoo/source-control-core/server/IssueTracker";
import { WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import { explained, stepFailure, unsureWrite, wasRefused } from "./stepFailures.ts";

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
  [
    "missingItem",
    forge({
      cause: new PullRequestOperationError({
        operation: "detail",
        detail: "no",
        reason: "not-found",
      }),
    }),
    undefined,
  ],
  ["missingState", stepFailure("Gone.", { code: "missingState", name: "Todo" }), undefined],
  ["unavailable", forge({ trouble: "unavailable", service: "linear" }), "linear"],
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
    // Only a person can connect an account, install a tool or name another item or state. A
    // service that is down, asks to wait or refuses the account keeps the run's own tries.
    const held = ["disconnected", "missingTool", "missingItem", "missingState"].includes(code);
    assert.strictEqual(told.held, held ? true : undefined);
  }),
);

const turnedDown = forge({
  cause: new IssueOperationError({
    operation: "comment",
    detail: "no",
    cause: new IssueTrackerError({
      tracker: linear,
      operation: "createComment",
      reason: "failed",
      detail: "no",
      refusal: "The comment is too long.",
    }),
  }),
});

it.effect("a write its service turned down says why, and waits for a person", () =>
  Effect.gen(function* () {
    const told = yield* Effect.flip(explained(step, () => "Bonjour")(Effect.fail(turnedDown)));
    assert.deepStrictEqual(told.failure, {
      code: "refused",
      service: "linear",
      said: "The comment is too long.",
      project: "project-1",
      writes: "Bonjour",
      fixable: true,
    });
    assert.isTrue(told.held);
    assert.isTrue(wasRefused(turnedDown, { whole: false }));
    // An earlier try may have written: this one's refusal does not say that nothing was.
    const { failure } = unsureWrite(turnedDown, { checkable: true });
    assert.deepStrictEqual(failure, {
      code: "failed",
      service: "linear",
      unsure: true,
      checkable: true,
    });
  }),
);

it.effect("a priority says that it is set again, and nothing else does", () =>
  Effect.gen(function* () {
    const unsure = unsureWrite(issue(), { checkable: true });
    const repeats = (action: "setPriority" | "setState") =>
      Effect.map(
        Effect.flip(
          explained({ id: "a", title: "", type: "issue", action, project: "p", issue: [] })(
            Effect.fail(unsure),
          ),
        ),
        (told) => told.failure.repeats,
      );
    assert.isTrue(yield* repeats("setPriority"));
    assert.isUndefined(yield* repeats("setState"));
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
      fixable: true,
    });
  }),
);
