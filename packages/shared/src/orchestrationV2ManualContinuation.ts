import {
  BOT_OWNERS_FOLDER_ERROR_CODE,
  isDeliveredProviderTurn,
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2ThreadProjection,
} from "@yunoo/contracts";

import {
  type FailureScanTurnItem,
  latestRootProviderFailure,
} from "./orchestrationV2ThreadError.ts";

/** Failures that come back however often the same message is sent. */
const LASTING_FAILURE_CODES: ReadonlySet<string> = new Set([
  BOT_OWNERS_FOLDER_ERROR_CODE,
  // `prepared-run.retry` prepares the workspace again and starts the same run.
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
]);

/**
 * Whether the agent may already have a run's message. A run gets its `startedAt` before the
 * provider can see the prompt, but a restart that cuts the send sets it back to null. The attempt
 * then still holds `sendStartedAt`, or `startedModes` alone when an older server started it. A
 * continuation sends the message of the run it continues, so that run counts too.
 */
export function agentMayHaveMessage(
  run: Pick<OrchestrationV2Run, "id" | "startedAt" | "manualContinuationOfRunId">,
  projection: {
    readonly runs: ReadonlyArray<
      Pick<OrchestrationV2Run, "id"> &
        Partial<Pick<OrchestrationV2Run, "startedAt" | "manualContinuationOfRunId">>
    >;
    readonly attempts: ReadonlyArray<
      Pick<OrchestrationV2RunAttempt, "runId" | "sendStartedAt" | "startedModes">
    >;
  },
): boolean {
  type SourceRun = (typeof projection.runs)[number];
  const visited = new Set<OrchestrationV2Run["id"]>();
  let current: SourceRun | undefined = run;
  while (current !== undefined && !visited.has(current.id)) {
    const { id, startedAt, manualContinuationOfRunId }: SourceRun = current;
    if (
      startedAt !== null ||
      projection.attempts.some(
        (attempt) =>
          attempt.runId === id &&
          (attempt.sendStartedAt !== undefined || attempt.startedModes !== undefined),
      )
    ) {
      return true;
    }
    if (manualContinuationOfRunId === undefined) return false;
    visited.add(id);
    current = projection.runs.find((source) => source.id === manualContinuationOfRunId);
  }
  // The run it continues is not loaded, so nothing tells.
  return true;
}

/**
 * Whether a manual continuation can send this failed run's message again without doing anything
 * twice: no agent can have received it.
 */
export function isRetryableUnsentRun(
  run: OrchestrationV2Run,
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "attempts" | "providerTurns"> & {
    readonly turnItems: ReadonlyArray<FailureScanTurnItem>;
  },
): boolean {
  if (run.status !== "failed" || agentMayHaveMessage(run, projection)) return false;
  const failure = latestRootProviderFailure(run, projection.turnItems);
  return (
    failure !== null &&
    failure.class !== "validation_error" &&
    failure.retryable !== false &&
    !(failure.code !== null && LASTING_FAILURE_CODES.has(failure.code)) &&
    unsentManualContinuationSource({ manualContinuationOfRunId: run.id }, projection) !== undefined
  );
}

export function unsentManualContinuationSource(
  run: Pick<OrchestrationV2Run, "manualContinuationOfRunId"> | undefined,
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "attempts" | "providerTurns">,
) {
  let sourceId = run?.manualContinuationOfRunId;
  if (sourceId === undefined) return undefined;
  const runs = new Map(projection.runs.map((source) => [source.id, source]));
  const acceptedAttempts = new Set(
    projection.providerTurns.filter(isDeliveredProviderTurn).map((turn) => turn.runAttemptId),
  );
  const latestAttempt = (
    runId: OrchestrationV2Run["id"],
    matches: (attempt: (typeof projection.attempts)[number]) => boolean,
  ) =>
    Math.max(
      0,
      ...projection.attempts
        .filter((attempt) => attempt.runId === runId && matches(attempt))
        .map((attempt) => attempt.attemptOrdinal),
    );
  const visited = new Set<OrchestrationV2Run["id"]>();
  while (sourceId !== undefined && !visited.has(sourceId)) {
    visited.add(sourceId);
    const source = runs.get(sourceId);
    if (source === undefined) return undefined;
    const accepted = latestAttempt(sourceId, (attempt) => acceptedAttempts.has(attempt.id));
    // An accepted attempt delivered everything before it; only a later steering restart's message is unsent.
    const restarted = latestAttempt(sourceId, (attempt) => attempt.reason === "steering_restart");
    if (restarted > accepted) return source;
    if (accepted > 0) return undefined;
    if (source.manualContinuationOfRunId === undefined) return source;
    sourceId = source.manualContinuationOfRunId;
  }
  return undefined;
}
