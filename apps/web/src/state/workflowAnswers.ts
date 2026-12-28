import type { EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

/**
 * Reasons typed and not sent, by `workflowQuestionKey`: one for a question wherever it is shown.
 * They outlive the view, which can close or show another run while a person writes.
 */
export const workflowReasonsAtom = Atom.family((_environmentId: EnvironmentId) =>
  Atom.make<ReadonlyMap<string, string>>(new Map()).pipe(Atom.keepAlive),
);
