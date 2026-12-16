import { assert } from "@effect/vitest";
import type { ProviderReplayTranscript } from "@yunoo/contracts";

import type { OrchestratorV2ScenarioResult } from "../../OrchestratorScenario.ts";
import {
  assertAllRuntimeRequestsResolved,
  assertAssistantTextIncludes,
  assertBaseProjection,
  assertRuntimeRequestKinds,
  assertSemanticProjectionIntegrity,
  assertUserMessagesInclude,
  field,
  projectionFor,
} from "../shared.ts";
import { ompFrames, ompPermissionRequestCount, ompReopenMethods } from "../omp_support.ts";
import { OMP_MODE_FIRST_PROMPT, OMP_MODE_SECOND_PROMPT } from "./input.ts";

/**
 * Supervised asks once. The switch to Full access relaunches `omp acp` and reopens the same omp
 * session, and the second command then runs without omp asking.
 */
export function assertOmpModeSwitchOutput(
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
  assertUserMessagesInclude(projection, [OMP_MODE_FIRST_PROMPT, OMP_MODE_SECOND_PROMPT]);
  assertAssistantTextIncludes(projection, "omp supervised done");
  assertAssistantTextIncludes(projection, "omp full access done");

  assert.equal(ompPermissionRequestCount(transcript), 1, "only the Supervised command asks");
  assertRuntimeRequestKinds(projection, ["command"]);
  assertAllRuntimeRequestsResolved(projection);

  assert.deepEqual(ompReopenMethods(transcript), ["session/resume"]);
  const sessionIds = new Set(
    ompFrames(transcript).flatMap((row) =>
      row.direction === "yunoo" && row.method === "session/prompt"
        ? [field(field(row.frame, "params"), "sessionId")]
        : [],
    ),
  );
  assert.equal(sessionIds.size, 1, "both prompts run in the same omp session");
  assert.lengthOf(
    projection.turnItems.filter((item) => item.type === "command_execution"),
    2,
  );
}
