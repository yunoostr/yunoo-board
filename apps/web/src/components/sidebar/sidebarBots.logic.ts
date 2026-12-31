import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { BotId, BotLayout, EnvironmentId } from "@yunoo/contracts";

/** A bot as the sidebar lists it, with the environment it lives on. */
export interface SidebarBot {
  readonly environmentId: EnvironmentId;
  readonly bot: ShownBot;
}

/**
 * The bots the sidebar shows, top to bottom: per environment, the ungrouped ones, then each open
 * group. What Cmd 1 to 9 open in the bots mode.
 */
export function shownSidebarBots(input: {
  readonly layouts: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly layout: BotLayout;
  }>;
  readonly bots: ReadonlyArray<SidebarBot>;
  readonly isGroupCollapsed: (
    environmentId: EnvironmentId,
    groupId: BotLayout["groups"][number]["id"],
  ) => boolean;
}): ReadonlyArray<SidebarBot> {
  return input.layouts.flatMap(({ environmentId, layout }) => {
    const own = input.bots.filter((entry) => entry.environmentId === environmentId);
    const byId = new Map(own.map((entry) => [entry.bot.id, entry]));
    const pick = (ids: ReadonlyArray<BotId>) =>
      ids.flatMap((id) => {
        const entry = byId.get(id);
        return entry === undefined ? [] : [entry];
      });
    return [
      ...pick(layout.ungrouped),
      ...layout.groups.flatMap((group) =>
        input.isGroupCollapsed(environmentId, group.id) ? [] : pick(group.botIds),
      ),
    ];
  });
}

/** The key of a bot's row in the sidebar, beside the thread and draft rows' own. */
export const sidebarBotRowKey = (environmentId: string, botId: string) =>
  `bot:${environmentId}:${botId}`;
