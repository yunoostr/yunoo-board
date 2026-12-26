// Why a step of an automation failed, as data: the app writes the sentence and offers what to do.
import {
  AUTOMATION_TRIGGER_ID,
  type AutomationStep,
  AutomationStorageError,
  IssueOperationError,
  IssueUnavailableError,
  PullRequestOperationError,
  PullRequestUnavailableError,
  type WorkflowStepFailure,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { StepFailure, wholeText } from "../workflows/workflow.ts";
import { WorkflowForgeError } from "../workflows/WorkflowForge.ts";

/** The failures an automation's steps give; an engine's own are read as `failed`. */
export type StepFailureCode =
  /** The account of `service` is not connected, or no longer. */
  | "disconnected"
  /** The tool `service` is read through is not installed on this machine. */
  | "missingTool"
  /** The service, or this server, did not answer. */
  | "unavailable"
  /** The service asks to wait. */
  | "waiting"
  /** The project has no tracker or host a step can use. */
  | "notConnected"
  | "missingProject"
  /** The issue or the pull request is gone, or never was. */
  | "missingItem"
  /** The state `name` is gone from the tracker. */
  | "missingState"
  | "missingWorkflow"
  /** The account may read and not write. */
  | "readOnly"
  /** A rule compares `name`, which is not a number. */
  | "notANumber"
  /** No approval showed the commit to merge. */
  | "notApproved"
  /** Commits came after the approval. */
  | "newCommits"
  /** The service turned the write down and made nothing of it; `said` is why, in its words. */
  | "refused"
  /** The service cannot tell whether an earlier try wrote: a person has to look. */
  | "unverified"
  | "unsupported"
  | "failed";

type Cause = Omit<WorkflowStepFailure, "code" | "writes"> & { readonly code: StepFailureCode };

export const stepFailure = (reason: string, cause: Cause) =>
  new StepFailure({ reason, failure: cause });

const isIssueUnavailable = Schema.is(IssueUnavailableError);
const isIssueOperation = Schema.is(IssueOperationError);
const isPullRequestUnavailable = Schema.is(PullRequestUnavailableError);
const isPullRequestOperation = Schema.is(PullRequestOperationError);

/** What a service's client says of an error it wraps, whichever client it is. */
const Wrapped = Schema.Struct({
  _tag: Schema.optional(Schema.String),
  /** A word, or the error of the library that sent the request. */
  reason: Schema.optional(
    Schema.Union([
      Schema.String,
      Schema.Struct({ _tag: Schema.String, status: Schema.optional(Schema.Number) }),
    ]),
  ),
  tracker: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  refusal: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
});
const isWrapped = Schema.is(Wrapped);
const WRAPPED_AT_MOST = 10;

/** The service `error` came from, what it said if it turned a write down, or if it never answered. */
const sentTo = (error: WorkflowForgeError) => {
  let service: string | undefined;
  let refusal: string | undefined;
  let unanswered = false;
  let { cause } = error;
  for (let depth = 0; depth < WRAPPED_AT_MOST && isWrapped(cause); depth++) {
    const { _tag: tag, reason } = cause;
    service ??= cause.tracker ?? cause.provider;
    refusal ??= cause.refusal;
    unanswered ||=
      tag === "TimeoutError" ||
      reason === "unreachable" ||
      (typeof reason === "object" &&
        reason._tag === "TransportError" &&
        reason.status === undefined);
    cause = cause.cause;
  }
  return { service, refusal, unanswered };
};

/** Why a tracker or a host refused or did not answer. */
export const causeOf = (error: WorkflowForgeError): Cause => {
  const { cause, service } = error;
  const at = {
    ...(service === undefined ? {} : { service }),
    ...(error.account === undefined ? {} : { account: error.account }),
  };
  if (error.trouble !== undefined) return { ...at, code: error.trouble };
  if (isIssueUnavailable(cause)) {
    const on = cause.tracker === undefined ? at : { ...at, service: cause.tracker };
    return {
      ...on,
      code:
        cause.reason === "tracker-unsupported"
          ? "notConnected"
          : cause.reason === "tool-missing"
            ? "missingTool"
            : "disconnected",
    };
  }
  if (isPullRequestUnavailable(cause)) {
    const on = cause.provider === undefined ? at : { ...at, service: cause.provider };
    return {
      ...on,
      code:
        cause.reason === "cli-missing"
          ? "missingTool"
          : cause.reason === "cli-unauthenticated"
            ? "disconnected"
            : "notConnected",
    };
  }
  const sent = sentTo(error);
  const on = sent.service === undefined ? at : { service: sent.service, ...at };
  if (sent.refusal !== undefined) return { ...on, code: "refused", said: sent.refusal };
  const otherwise = sent.unanswered ? "unavailable" : "failed";
  if (isIssueOperation(cause)) {
    return {
      ...on,
      code:
        cause.reason === "rate-limited"
          ? "waiting"
          : cause.reason === "not-found"
            ? "missingItem"
            : cause.reason === "read-only"
              ? "readOnly"
              : otherwise,
    };
  }
  if (isPullRequestOperation(cause)) {
    return {
      ...on,
      code:
        cause.reason === "not-found"
          ? "missingItem"
          : cause.reason === "head-moved"
            ? "newCommits"
            : otherwise,
    };
  }
  return { ...on, code: otherwise };
};

export type StepError = WorkflowForgeError | AutomationStorageError | StepFailure;

export const failureOf = (error: StepError): Pick<StepFailure, "reason" | "failure"> =>
  error._tag === "StepFailure"
    ? error
    : {
        reason: wholeText(error),
        failure: error._tag === "WorkflowForgeError" ? causeOf(error) : { code: "failed" },
      };

const REFUSED: ReadonlySet<string> = new Set<StepFailureCode>([
  "disconnected",
  "missingTool",
  "readOnly",
  "notConnected",
  "missingProject",
  "refused",
]);
const REFUSED_WHOLE: ReadonlySet<string> = new Set<StepFailureCode>([
  "waiting",
  "missingItem",
  "newCommits",
]);

/**
 * Whether a write that failed was turned down, so nothing of it was written. One that takes
 * several calls to the service, such as filing an issue, may be turned down halfway: not `whole`.
 */
export const wasRefused = (error: StepError, options: { readonly whole: boolean }) => {
  const { code } = failureOf(error).failure;
  return REFUSED.has(code) || (options.whole && REFUSED_WHOLE.has(code));
};

/**
 * The failure of a write that may have gone through all the same, and whether a try can tell; if
 * not, `skippable` says whether a person may.
 */
export const unsureWrite = (
  error: StepError,
  options: { readonly checkable: boolean; readonly skippable?: boolean },
) => {
  const { reason, failure: known } = failureOf(error);
  // This try was refused, and an earlier one may still have written.
  const { said: _said, ...rest } = known;
  const failure = known.code === "refused" ? { ...rest, code: "failed" } : known;
  return new StepFailure({
    reason,
    failure: {
      ...failure,
      unsure: true,
      ...(options.checkable
        ? { checkable: true }
        : options.skippable === true
          ? { skippable: true }
          : {}),
    },
  });
};

const FIXABLE: ReadonlySet<string> = new Set<StepFailureCode>([
  "refused",
  "missingItem",
  "missingState",
]);

/**
 * Whether what a step writes is what stopped it, so a person may correct it for the run: never
 * while an earlier try may have written, nor for a merge, which only an approval decides, nor for
 * what started the run, which is no step of its graph.
 */
export const isFixable = (error: StepError, step: AutomationStep) => {
  const { failure } = failureOf(error);
  return (
    FIXABLE.has(failure.code) &&
    failure.unsure !== true &&
    step.id !== AUTOMATION_TRIGGER_ID &&
    (step.type === "issue" || (step.type === "pullRequest" && step.action !== "merge")) &&
    // What a new issue is filed in is the project's, which stays.
    (step.type !== "issue" || step.action !== "create" || failure.code === "refused")
  );
};

/** `error` with what the step knows of itself: its project, and the text it was going to write. */
const told = (error: StepError, step: AutomationStep, writes: string | undefined): StepFailure => {
  const known = failureOf(error);
  const project = "project" in step && typeof step.project === "string" ? step.project : undefined;
  return new StepFailure({
    reason: known.reason,
    failure: {
      ...(project === undefined ? {} : { project }),
      ...known.failure,
      // No service gives an issue's priority back.
      ...(known.failure.checkable === true && step.type === "issue" && step.action === "setPriority"
        ? { repeats: true }
        : {}),
      ...(isFixable(error, step) ? { fixable: true } : {}),
      ...(writes === undefined || writes.trim() === "" ? {} : { writes }),
    },
    // Trying again changes nothing until a person reconnects the account, installs the tool or
    // changes the step, and could write twice until one has looked whether the write went through.
    ...(known.failure.code === "disconnected" ||
    known.failure.code === "missingTool" ||
    known.failure.code === "refused" ||
    known.failure.code === "missingItem" ||
    known.failure.code === "missingState" ||
    (known.failure.unsure === true && known.failure.checkable !== true)
      ? { held: true }
      : {}),
  });
};

/** Says why the code of `step` failed, and what it was going to write. */
export const explained =
  (step: AutomationStep, writes?: () => string) =>
  <A, R>(code: Effect.Effect<A, StepError, R>): Effect.Effect<A, StepFailure, R> =>
    Effect.mapError(code, (error) => told(error, step, writes?.()));

/**
 * A service may not find at once what it was just given. Nothing was written then, so a step looks
 * again before it says the item is missing.
 */
export const MISSING_AT_FIRST = {
  after: "15 seconds",
  when: ({ failure }: StepFailure) => failure.code === "missingItem" && failure.unsure !== true,
} as const;
