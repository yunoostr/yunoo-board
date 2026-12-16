import type { OrchestratorFixtureInput } from "../shared.ts";

export const OMP_COMMAND_PROMPT =
  "Run the shell command `echo omp-command-ok`, then reply exactly: omp command done";

/** Supervised: omp asks before the command and the user approves it. */
export function ompCommandApprovedInput(): OrchestratorFixtureInput {
  return {
    runtimeMode: "approval-required",
    steps: [
      { type: "message", text: OMP_COMMAND_PROMPT },
      { type: "approve_next_runtime_request" },
    ],
  };
}
