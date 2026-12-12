import { useAtomValue } from "@effect/atom-react";
import { createBotEnvironmentAtoms } from "@yunoo/client-runtime/state/bots";
import { createBotMailEnvironmentAtoms } from "@yunoo/client-runtime/state/botMail";
import type { Bot, BotId, BotMemoryPath, BotMessage, EnvironmentId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { useEnvironmentQuery, useEnvironmentQueryData } from "./query";

export const botEnvironment = createBotEnvironmentAtoms(connectionAtomRuntime);

export const botMailEnvironment = createBotMailEnvironmentAtoms(connectionAtomRuntime);

const NO_BOTS: ReadonlyArray<Bot> = [];
const NO_MAIL: ReadonlyArray<BotMessage> = [];

/** The mail between the bots of this computer's own server, oldest first. */
export function usePrimaryBotMail(): {
  readonly environmentId: EnvironmentId | null;
  readonly messages: ReadonlyArray<BotMessage>;
} {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const messages = useEnvironmentQueryData(
    environmentId === null ? null : botMailEnvironment.list({ environmentId, input: {} }),
  );
  return { environmentId, messages: messages ?? NO_MAIL };
}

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

/** The skills the bot can take: its own folder, Claude Code, and its projects. */
export function usePrimaryBotSkills(id: BotId | null) {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return useEnvironmentQuery(
    environmentId === null || id === null
      ? null
      : botEnvironment.skills({ environmentId, input: { id } }),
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
