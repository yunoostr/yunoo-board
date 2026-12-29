import {
  BOT_OWNERS_FOLDER_ERROR_CODE,
  isDeliveredProviderTurn,
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  type OrchestrationV2Run,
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
 * Whether a manual continuation can send this failed run's message again without doing anything
 * twice: the run ended before it started, so no agent ever received the message. A run gets its
 * `startedAt` before the provider can see the prompt.
 */
export function isRetryableUnsentRun(
  run: OrchestrationV2Run,
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "attempts" | "providerTurns"> & {
    readonly turnItems: ReadonlyArray<FailureScanTurnItem>;
  },
): boolean {
  if (run.status !== "failed" || run.startedAt !== null) return false;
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
