import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef, useState } from "react";
import { createBotEnvironmentAtoms } from "@yunoo/client-runtime/state/bots";
import { createBotMailEnvironmentAtoms } from "@yunoo/client-runtime/state/botMail";
import type { Bot, BotId, BotMemoryPath, BotMessage, EnvironmentId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { useEnvironmentQuery, useEnvironmentQueryData } from "./query";
import { useAtomCommand } from "./use-atom-command";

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

/**
 * Makes a bot with a placeholder name and opens its settings. Null until the server is known
 * and while a bot is being made, so a second click cannot make a second bot.
 */
export function useCreateBot(): (() => Promise<void>) | null {
  const gt = useGT();
  const navigate = useNavigate();
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const create = useAtomCommand(botEnvironment.create);
  const [pending, setPending] = useState(false);
  // Two clicks can arrive before the render that disables the button.
  const running = useRef(false);
  if (environmentId === null || pending) return null;
  return async () => {
    if (running.current) return;
    running.current = true;
    setPending(true);
    const result = await create({ environmentId, input: { name: gt`New bot` } });
    running.current = false;
    setPending(false);
    if (result._tag === "Success") {
      await navigate({ to: "/settings/bots/$botId", params: { botId: result.value.id } });
    }
  };
}
