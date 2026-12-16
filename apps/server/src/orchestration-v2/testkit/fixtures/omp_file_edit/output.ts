import { assert } from "@effect/vitest";
import type { ProviderReplayTranscript } from "@yunoo/contracts";

import type { OrchestratorV2ScenarioResult } from "../../OrchestratorScenario.ts";
import {
  assertAssistantTextIncludes,
  assertBaseProjection,
  assertSemanticProjectionIntegrity,
  assertUserMessagesInclude,
  projectionFor,
} from "../shared.ts";
import { ompPermissionRequestCount } from "../omp_support.ts";
import { OMP_EDIT_FILE, OMP_EDIT_PROMPT } from "./input.ts";

/** Full access: omp writes the file without asking, and the write projects as a file change. */
export function assertOmpFileEditOutput(
  result: OrchestratorV2ScenarioResult,
  transcript: ProviderReplayTranscript,
) {
  assertBaseProjection({ result, transcript, runCount: 1, runStatuses: ["completed"] });
  const projection = projectionFor(result, transcript.scenario);
  assertSemanticProjectionIntegrity(projection);
  assertUserMessagesInclude(projection, [OMP_EDIT_PROMPT]);
  assert.equal(ompPermissionRequestCount(transcript), 0, "Full access never asks");
  assert.lengthOf(projection.runtimeRequests, 0);

  const edit = projection.turnItems.find((item) => item.type === "file_change");
  assert.isDefined(edit, "the write must project a file_change item");
  assert.isTrue(edit.fileName.endsWith(OMP_EDIT_FILE));
  assert.equal(edit.status, "completed");
  assertAssistantTextIncludes(projection, "omp edit done");
}
