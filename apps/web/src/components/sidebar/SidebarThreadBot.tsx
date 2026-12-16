import type { BotId, EnvironmentId } from "@yunoo/contracts";

import { useBotsOf } from "~/state/bots";
import { StillBotAvatar } from "../bots/BotAvatar";

/** The bot that took the thread, looked up in the thread's own environment; nothing while it loads or if it is gone. */
function useThreadBot(environmentId: EnvironmentId, botId: BotId) {
  return useBotsOf(environmentId).bots.find((bot) => bot.id === botId) ?? null;
}

/** The bot's small bouille beside a thread's title. */
export function SidebarThreadBotFace(props: { environmentId: EnvironmentId; botId: BotId }) {
  const bot = useThreadBot(props.environmentId, props.botId);
  return bot === null ? null : (
    <span aria-label={bot.name} role="img" className="inline-flex shrink-0">
      <StillBotAvatar environmentId={props.environmentId} bot={bot} size={16} />
    </span>
  );
}

/** A line of the thread's hover card: the bot's bouille and name. */
export function SidebarThreadBotLine(props: { environmentId: EnvironmentId; botId: BotId }) {
  const bot = useThreadBot(props.environmentId, props.botId);
  return bot === null ? null : (
    <div className="flex min-w-0 items-center gap-2">
      <StillBotAvatar environmentId={props.environmentId} bot={bot} size={12} />
      <div className="min-w-0 truncate text-foreground/75">{bot.name}</div>
    </div>
  );
}
