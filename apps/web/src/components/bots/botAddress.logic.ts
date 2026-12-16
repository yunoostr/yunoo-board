import type { Bot, EnvironmentId } from "@yunoo/contracts";

/** A bot with the environment it lives on: bot ids are only unique within one environment. */
export interface EnvironmentBot {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}

/** The bot `botId` of `environmentId`, or undefined when that environment has no such bot. */
export function findEnvironmentBot(
  entries: ReadonlyArray<EnvironmentBot>,
  environmentId: string,
  botId: string,
): EnvironmentBot | undefined {
  return entries.find((entry) => entry.environmentId === environmentId && entry.bot.id === botId);
}

/**
 * Where an address without an environment points: the bot of that id on the primary environment,
 * else the only bot of that id. Null when there are several or none.
 */
export function resolveLegacyBot(
  entries: ReadonlyArray<EnvironmentBot>,
  primaryEnvironmentId: EnvironmentId | null,
  botId: string,
): EnvironmentBot | null {
  const matches = entries.filter((entry) => entry.bot.id === botId);
  return (
    matches.find((entry) => entry.environmentId === primaryEnvironmentId) ??
    (matches.length === 1 ? matches[0] : undefined) ??
    null
  );
}
