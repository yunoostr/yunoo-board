import { assert } from "@effect/vitest";
import type { ProviderReplayTranscript } from "@yunoo/contracts";

import type { OrchestratorV2ScenarioResult } from "../../OrchestratorScenario.ts";
import {
  assertBaseProjection,
  assertSemanticProjectionIntegrity,
  assertUserMessagesInclude,
  projectionFor,
  TURN_INTERRUPT_MID_TOOL_PROMPT,
} from "../shared.ts";
import { ompFrames } from "../omp_support.ts";

/** Stop reaches omp while its command runs; omp cancels the prompt and the run shows interrupted. */
export function assertOmpTurnInterruptMidToolOutput(
  result: OrchestratorV2ScenarioResult,
  transcript: ProviderReplayTranscript,
) {
  const methods = ompFrames(transcript).map((row) => row.method);
  assert.include(methods, "session/cancel", "Stop must send session/cancel to omp");
  assertBaseProjection({ result, transcript, runCount: 1, runStatuses: ["interrupted"] });
  const projection = projectionFor(result, transcript.scenario);
  assertSemanticProjectionIntegrity(projection);
  assertUserMessagesInclude(projection, [TURN_INTERRUPT_MID_TOOL_PROMPT]);

  const command = projection.turnItems.find((item) => item.type === "command_execution");
  assert.isDefined(command, "the running command must project a command_execution item");
  assert.include(command.input, "node -e");
  assert.equal(command.status, "interrupted");
  assert.isFalse(projection.turnItems.some((item) => item.status === "failed"));
  assert.equal(projection.providerTurns[0]?.status, "interrupted");
}
