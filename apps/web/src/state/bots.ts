import { useAtomValue } from "@effect/atom-react";
import { createBotEnvironmentAtoms } from "@yunoo/client-runtime/state/bots";
import type { Bot, BotId, BotMemoryPath, EnvironmentId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { useEnvironmentQuery, useEnvironmentQueryData } from "./query";

const botEnvironment = createBotEnvironmentAtoms(connectionAtomRuntime);

const NO_BOTS: ReadonlyArray<Bot> = [];

/** The bots of this computer's own server, oldest first. */
export function usePrimaryBots(): {
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
  /** False until the server has sent its first list. */
  readonly loaded: boolean;
} {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const bots = useEnvironmentQueryData(
    environmentId === null ? null : botEnvironment.list({ environmentId, input: {} }),
  );
  return { environmentId, bots: bots ?? NO_BOTS, loaded: bots !== null };
}

/** The bot with its `SOUL.md` instructions. */
export function usePrimaryBotDetails(id: BotId) {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return useEnvironmentQuery(
    environmentId === null ? null : botEnvironment.details({ environmentId, input: { id } }),
  );
}

/** `MEMORY.md` or one file of `memory/`; a null path reads nothing. */
export function usePrimaryBotMemory(id: BotId, path: BotMemoryPath | null) {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return useEnvironmentQuery(
    environmentId === null || path === null
      ? null
      : botEnvironment.memory({ environmentId, input: { id, path } }),
  );
}
