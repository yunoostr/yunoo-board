import { useAtomValue } from "@effect/atom-react";
import { createBotEnvironmentAtoms } from "@yunoo/client-runtime/state/bots";
import { createBotMailEnvironmentAtoms } from "@yunoo/client-runtime/state/botMail";
import type { Bot, BotId, BotMemoryPath, BotMessage, EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentBot } from "../components/bots/botAddress.logic";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { environmentQueryDataAtom, useEnvironmentQuery, useEnvironmentQueryData } from "./query";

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

interface EnvironmentBots {
  readonly entries: ReadonlyArray<EnvironmentBot>;
  readonly loaded: boolean;
}

function sameEnvironmentBots(a: EnvironmentBots, b: EnvironmentBots): boolean {
  return (
    a.loaded === b.loaded &&
    a.entries.length === b.entries.length &&
    a.entries.every(
      (entry, index) =>
        entry.environmentId === b.entries[index]?.environmentId &&
        entry.bot === b.entries[index]?.bot,
    )
  );
}

const environmentBotsAtom = Atom.make((get): EnvironmentBots => {
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const entries: Array<EnvironmentBot> = [];
  let loaded = connected.length > 0;
  for (const environmentId of connected) {
    const list = botEnvironment.list({ environmentId, input: {} });
    const bots = get(environmentQueryDataAtom(list));
    if (bots !== null) {
      for (const bot of bots) entries.push({ environmentId, bot });
    } else if (get(list)._tag === "Initial") {
      loaded = false;
    }
  }
  return { entries, loaded };
}).pipe(
  // The lists keep their identity until a bot changes, so a refetch brings no new render.
  Atom.withEquality<EnvironmentBots>(sameEnvironmentBots),
  Atom.withLabel("web-environment-bots"),
);

/**
 * The bots of every connected environment, in the order of the environments then oldest first.
 * `loaded` is true once each connected environment has answered, with its list or an error.
 */
export function useEnvironmentBots(): EnvironmentBots {
  return useAtomValue(environmentBotsAtom);
}

const canCreateBotAtom = Atom.make((get) =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).some((environmentId) =>
    get(botEnvironment.create.permissionAtom(environmentId)),
  ),
);

/** True when a connected environment lets the user create a bot. */
export function useCanCreateBot(): boolean {
  return useAtomValue(canCreateBotAtom);
}

/** The bot with its `SOUL.md` instructions. */
export function useBotDetails(environmentId: EnvironmentId | null, id: BotId) {
  return useEnvironmentQuery(
    environmentId === null ? null : botEnvironment.details({ environmentId, input: { id } }),
  );
}

/** The skills the bot can take: its own folder, Claude Code, and its projects. */
export function useBotSkills(environmentId: EnvironmentId | null, id: BotId | null) {
  return useEnvironmentQuery(
    environmentId === null || id === null
      ? null
      : botEnvironment.skills({ environmentId, input: { id } }),
  );
}

/** `MEMORY.md` or one file of `memory/`; a null path reads nothing. */
export function useBotMemory(
  environmentId: EnvironmentId | null,
  id: BotId,
  path: BotMemoryPath | null,
) {
  return useEnvironmentQuery(
    environmentId === null || path === null
      ? null
      : botEnvironment.memory({ environmentId, input: { id, path } }),
  );
}
