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
  projectionFor,
} from "../shared.ts";
import { ompPermissionRequestCount } from "../omp_support.ts";
import { OMP_COMMAND_PROMPT } from "./input.ts";

/** Supervised: omp asks once before the command, the user approves, and the command completes. */
export function assertOmpCommandApprovedOutput(
  result: OrchestratorV2ScenarioResult,
  transcript: ProviderReplayTranscript,
) {
  assertBaseProjection({ result, transcript, runCount: 1, runStatuses: ["completed"] });
  const projection = projectionFor(result, transcript.scenario);
  assertSemanticProjectionIntegrity(projection);
  assertUserMessagesInclude(projection, [OMP_COMMAND_PROMPT]);
  assert.equal(ompPermissionRequestCount(transcript), 1, "omp asks once before the command");
  assertRuntimeRequestKinds(projection, ["command"]);
  assertAllRuntimeRequestsResolved(projection);
  assert.equal(projection.runtimeRequests[0]?.decision, "accept");

  const command = projection.turnItems.find((item) => item.type === "command_execution");
  assert.isDefined(command, "the approved command must project a command_execution item");
  assert.include(command.input, "echo omp-command-ok");
  assert.equal(command.status, "completed");
  assertAssistantTextIncludes(projection, "omp command done");
}
