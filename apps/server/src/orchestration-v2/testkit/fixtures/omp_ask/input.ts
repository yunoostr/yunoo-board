import type { OrchestratorFixtureInput } from "../shared.ts";

export const OMP_ASK_PROMPT =
  "Use the ask tool once, with one question whose id is q1, to ask me which color I prefer, with the options red and blue. After I answer, reply with only the chosen color.";

/** omp's `ask` tool arrives as an ACP form; the user picks blue. */
export function ompAskInput(): OrchestratorFixtureInput {
  return {
    steps: [
      { type: "message", text: OMP_ASK_PROMPT },
      { type: "answer_next_user_input_request", answers: { q1: "blue" } },
    ],
  };
}
