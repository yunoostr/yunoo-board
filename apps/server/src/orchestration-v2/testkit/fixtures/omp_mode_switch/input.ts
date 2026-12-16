import type { OrchestratorFixtureInput } from "../shared.ts";

export const OMP_MODE_FIRST_PROMPT =
  "Run the shell command `echo omp-supervised-ok`, then reply exactly: omp supervised done";
export const OMP_MODE_SECOND_PROMPT =
  "Run the shell command `echo omp-full-access-ok`, then reply exactly: omp full access done";

/**
 * Supervised, then Full access: the mode change relaunches `omp acp` with `--approval-mode yolo`
 * and resumes the same omp session, so the second command runs without asking.
 */
export function ompModeSwitchInput(): OrchestratorFixtureInput {
  return {
    runtimeMode: "approval-required",
    steps: [
      { type: "message", text: OMP_MODE_FIRST_PROMPT },
      { type: "approve_next_runtime_request" },
      { type: "set_runtime_mode", runtimeMode: "full-access" },
      { type: "message", text: OMP_MODE_SECOND_PROMPT },
    ],
  };
}
