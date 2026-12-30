import type { ScopedThreadRef } from "@yunoo/contracts";

import { useEnvironmentBots } from "~/state/bots";
import { useQuietThreadShell } from "~/state/entities";

/** The name of the bot whose thread this is, or null for a thread without one. */
export function useThreadBotName(threadRef: ScopedThreadRef | null): string | null {
  const shell = useQuietThreadShell(threadRef);
  const { entries } = useEnvironmentBots();
  if (threadRef === null || shell?.source.botId === undefined) return null;
  return (
    entries.find(
      (entry) =>
        entry.environmentId === threadRef.environmentId && entry.bot.id === shell.source.botId,
    )?.bot.name ?? null
  );
}
