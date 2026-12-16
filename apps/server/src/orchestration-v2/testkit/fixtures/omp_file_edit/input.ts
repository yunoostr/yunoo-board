import type { OrchestratorFixtureInput } from "../shared.ts";

export const OMP_EDIT_FILE = "omp-edit-probe.txt";
const OMP_EDIT_CONTENT = "omp edit probe";
export const OMP_EDIT_PROMPT = `Create a file named ${OMP_EDIT_FILE} containing exactly: ${OMP_EDIT_CONTENT}. Use one file write tool call, then reply exactly: omp edit done`;

/** Full access: omp writes the file without asking. */
export function ompFileEditInput(): OrchestratorFixtureInput {
  return {
    runtimeMode: "full-access",
    steps: [{ type: "message", text: OMP_EDIT_PROMPT }],
  };
}
