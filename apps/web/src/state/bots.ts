import { useAtomValue } from "@effect/atom-react";
import { createBotEnvironmentAtoms } from "@yunoo/client-runtime/state/bots";
import type { Bot, EnvironmentId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { useEnvironmentQueryData } from "./query";

const botEnvironment = createBotEnvironmentAtoms(connectionAtomRuntime);

const NO_BOTS: ReadonlyArray<Bot> = [];

/** The bots of this computer's own server, oldest first. */
export function usePrimaryBots(): {
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
} {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const bots = useEnvironmentQueryData(
    environmentId === null ? null : botEnvironment.list({ environmentId, input: {} }),
  );
  return { environmentId, bots: bots ?? NO_BOTS };
}
