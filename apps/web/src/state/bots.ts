import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { createBotEnvironmentAtoms } from "@yunoo/client-runtime/state/bots";
import type { Bot, BotId, BotMemoryPath, EnvironmentId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { useEnvironmentQuery, useEnvironmentQueryData } from "./query";
import { useAtomCommand } from "./use-atom-command";

export const botEnvironment = createBotEnvironmentAtoms(connectionAtomRuntime);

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

/** Makes a bot with a placeholder name and opens its settings; null until the server is known. */
export function useCreateBot(): (() => Promise<void>) | null {
  const gt = useGT();
  const navigate = useNavigate();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const create = useAtomCommand(botEnvironment.create);
  if (environmentId === null) return null;
  return async () => {
    const result = await create({ environmentId, input: { name: gt`New bot` } });
    if (result._tag === "Success") {
      await navigate({ to: "/settings/bots/$botId", params: { botId: result.value.id } });
    }
  };
}
