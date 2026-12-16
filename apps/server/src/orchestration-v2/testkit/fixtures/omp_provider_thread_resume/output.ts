import { assert } from "@effect/vitest";
import type { ProviderReplayTranscript } from "@yunoo/contracts";

import type { OrchestratorV2ScenarioResult } from "../../OrchestratorScenario.ts";
import {
  assertAssistantTextIncludes,
  assertBaseProjection,
  assertSemanticProjectionIntegrity,
  assertUserMessagesInclude,
  field,
  projectionFor,
  PROVIDER_THREAD_RESUME_FIRST_PROMPT,
  PROVIDER_THREAD_RESUME_SECOND_PROMPT,
} from "../shared.ts";
import { ompFrames, ompReopenMethods } from "../omp_support.ts";

/**
 * After the idle release closes omp, the next turn reopens the same omp session in a new process
 * and omp answers from its history.
 */
export function assertOmpProviderThreadResumeOutput(
  result: OrchestratorV2ScenarioResult,
  transcript: ProviderReplayTranscript,
) {
  assertBaseProjection({
    result,
    transcript,
    runCount: 2,
    runStatuses: ["completed", "completed"],
  });
  const projection = projectionFor(result, transcript.scenario);
  assertSemanticProjectionIntegrity(projection);
  assertUserMessagesInclude(projection, [
    PROVIDER_THREAD_RESUME_FIRST_PROMPT,
    PROVIDER_THREAD_RESUME_SECOND_PROMPT,
  ]);
  assertAssistantTextIncludes(projection, "provider thread resume fixture first turn complete");
  assertAssistantTextIncludes(projection, "provider thread resume fixture second turn complete");

  const reopen = ompReopenMethods(transcript);
  assert.lengthOf(reopen, 1);
  assert.include(["session/load", "session/resume"], reopen[0]);
  const sessionIds = new Set(
    ompFrames(transcript).flatMap((row) =>
      row.direction === "yunoo" && row.method === "session/prompt"
        ? [field(field(row.frame, "params"), "sessionId")]
        : [],
    ),
  );
  assert.equal(sessionIds.size, 1, "both prompts run in the same omp session");
}
