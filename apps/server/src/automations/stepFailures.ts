// Why a step of an automation failed, as data: the app writes the sentence and offers what to do.
import {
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

const causeOf = (error: WorkflowForgeError): Cause => {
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
  if (isIssueOperation(cause)) {
    return {
      ...at,
      code:
        cause.reason === "rate-limited"
          ? "waiting"
          : cause.reason === "not-found"
            ? "missingItem"
            : cause.reason === "read-only"
              ? "readOnly"
              : "failed",
    };
  }
  if (isPullRequestOperation(cause)) {
    return {
      ...at,
      code:
        cause.reason === "not-found"
          ? "missingItem"
          : cause.reason === "head-moved"
            ? "newCommits"
            : "failed",
    };
  }
  return { ...at, code: "failed" };
};

export type StepError = WorkflowForgeError | AutomationStorageError | StepFailure;

const failureOf = (error: StepError): Pick<StepFailure, "reason" | "failure"> =>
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

/** The failure of a write that may have gone through all the same, and whether a try can tell. */
export const unsureWrite = (error: StepError, options: { readonly checkable: boolean }) => {
  const { reason, failure } = failureOf(error);
  return new StepFailure({
    reason,
    failure: { ...failure, unsure: true, ...(options.checkable ? { checkable: true } : {}) },
  });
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
      ...(writes === undefined || writes.trim() === "" ? {} : { writes }),
    },
    // Trying again changes nothing until a person reconnects the account or installs the tool, and
    // could write twice until one has looked whether the write went through.
    ...(known.failure.code === "disconnected" ||
    known.failure.code === "missingTool" ||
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
