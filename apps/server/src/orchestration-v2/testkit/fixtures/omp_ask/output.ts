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
import { OMP_ASK_PROMPT } from "./input.ts";

/** omp's `ask` tool reaches the user as a question, and the picked option goes back to omp. */
export function assertOmpAskOutput(
  result: OrchestratorV2ScenarioResult,
  transcript: ProviderReplayTranscript,
) {
  assertBaseProjection({ result, transcript, runCount: 1, runStatuses: ["completed"] });
  const projection = projectionFor(result, transcript.scenario);
  assertSemanticProjectionIntegrity(projection);
  assertUserMessagesInclude(projection, [OMP_ASK_PROMPT]);
  assertRuntimeRequestKinds(projection, ["user_input"]);
  assertAllRuntimeRequestsResolved(projection);

  const question = projection.turnItems.find((item) => item.type === "user_input_request");
  assert.isDefined(question, "the ask tool must project a user_input_request item");
  assert.equal(question.questions[0]?.question, "Which color do you prefer?");
  assert.deepEqual(
    question.questions[0]?.options?.map((option) => option.value),
    ["red", "blue"],
  );

  // The recorded answer is what omp received: the picked option under the question's id.
  const answer = transcript.entries.find(
    (entry) =>
      entry.type === "expect_outbound" &&
      field(entry.frame, "method") === "elicitation/create" &&
      field(entry.frame, "kind") === "response",
  );
  assert.deepEqual(
    field(field(answer?.type === "runtime_exit" ? undefined : answer?.frame, "result"), "content"),
    {
      q1: "blue",
    },
  );
  assertAssistantTextIncludes(projection, "blue");
}
