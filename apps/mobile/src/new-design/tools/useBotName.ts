import type { BotId, EnvironmentId } from "@yunoo/contracts";

import { useEnvironmentBots } from "../../state/bot-directory";

/** The name of the bot that owns a thread; null for a thread no known bot owns. */
export function useBotName(environmentId: EnvironmentId, botId: BotId | undefined): string | null {
  const bots = useEnvironmentBots(environmentId);
  return botId === undefined ? null : (bots.find((bot) => bot.id === botId)?.name ?? null);
}
