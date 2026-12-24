// A run for real in a test, as the app does it: a try first, then the run that try allows.
import { type AutomationId, AutomationRunError } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as AutomationRuns from "../AutomationRuns.ts";
import * as Automations from "../Automations.ts";

/** What a run for real needs, from a try of the version that runs now. */
export const triedRun = Effect.fnUntraced(function* (input: {
  readonly id: AutomationId;
  readonly item?: string;
}) {
  const runs = yield* AutomationRuns.AutomationRuns;
  const automations = yield* Automations.Automations;
  const { id } = input;
  const { published, publishedVersion, draft } = yield* automations.find({ id });
  const { tryId } = yield* runs.tryIt({ ...input, graph: published ?? draft.graph });
  return { id, version: publishedVersion ?? 0, ...(tryId === undefined ? {} : { tryId }) };
});

export const launch = Effect.fnUntraced(function* (input: Parameters<typeof triedRun>[0]) {
  const runs = yield* AutomationRuns.AutomationRuns;
  return yield* runs.runNow(yield* triedRun(input), "test");
});

const isRunError = Schema.is(AutomationRunError);
/** The code a run for real is refused with. */
export const refusedCode = <A, E, R>(run: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(run), (error) => (isRunError(error) ? error.code : undefined));
