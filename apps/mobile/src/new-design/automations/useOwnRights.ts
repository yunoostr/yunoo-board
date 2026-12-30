import { useAtomValue } from "@effect/atom-react";
import type { OwnRights } from "@yunoo/client-runtime/automation-review";
import type { EnvironmentId } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";

import { botEnvironment } from "../../state/bots";

/** What the bot of a step may do by itself, as its machine says it now; undefined when not known. */
export function useOwnRights(environmentId: EnvironmentId): OwnRights {
  const list = useAtomValue(botEnvironment.list({ environmentId, input: {} }));
  const bots = AsyncResult.getOrElse(list, () => null);
  return (step) =>
    step.environment === undefined
      ? bots?.find((each) => each.id === step.bot)?.permissions
      : undefined;
}
