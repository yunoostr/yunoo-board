import { type BotThread, botThreads, rootBotThreads } from "@yunoo/client-runtime/state/botStatus";
import type { BotId, EnvironmentId } from "@yunoo/contracts";

import type { BotDirectory, DirectoryBot } from "../../state/bot-directory.logic";

export type BotsListItem =
  | { readonly type: "featured"; readonly key: string; readonly bot: DirectoryBot }
  | {
      readonly type: "group";
      readonly key: string;
      readonly name: string;
      readonly count: number;
      readonly collapsed: boolean;
      /** Set when several environments are connected, so the group says whose it is. */
      readonly environmentId: EnvironmentId | null;
    }
  | { readonly type: "bot"; readonly key: string; readonly bot: DirectoryBot }
  | { readonly type: "loading"; readonly key: string }
  | { readonly type: "silent"; readonly key: string; readonly machines: ReadonlyArray<string> }
  | { readonly type: "empty"; readonly key: string };

const botKey = (bot: DirectoryBot) => `${bot.environmentId}:${bot.bot.id}`;

/** What a group's folded state is saved under: group ids are only unique inside one environment. */
export const groupCollapseKey = (environmentId: EnvironmentId, groupId: string) =>
  `${environmentId}:${groupId}`;

/**
 * The rows of the Bots tab: the featured bot, then each environment's ungrouped bots (no heading)
 * and its groups. A folded group keeps its heading and drops its bots; a group with no bot left
 * to show has no heading.
 */
export function buildBotsListItems(
  directory: BotDirectory,
  collapsedGroups: ReadonlySet<string>,
): ReadonlyArray<BotsListItem> {
  const items: Array<BotsListItem> = [];
  if (directory.featuredBot !== null) {
    items.push({ type: "featured", key: "featured", bot: directory.featuredBot });
  }
  for (const block of directory.blocks) {
    for (const bot of block.ungrouped) items.push({ type: "bot", key: botKey(bot), bot });
    for (const group of block.groups) {
      if (group.bots.length === 0) continue;
      const key = groupCollapseKey(block.environmentId, group.id);
      const collapsed = collapsedGroups.has(key);
      items.push({
        type: "group",
        key: `group:${key}`,
        name: group.name,
        count: group.bots.length,
        collapsed,
        environmentId: directory.showEnvironment ? block.environmentId : null,
      });
      if (collapsed) continue;
      for (const bot of group.bots) items.push({ type: "bot", key: botKey(bot), bot });
    }
  }
  if (items.length === 0) {
    items.push(
      directory.silent.length > 0
        ? { type: "silent", key: "silent", machines: directory.silent }
        : directory.loading
          ? { type: "loading", key: "loading" }
          : { type: "empty", key: "empty" },
    );
  }
  return items;
}

export type BotLine = "working" | "waiting" | "error" | "offline" | "rest";

/** What leads the second line of a row; a resting bot, or one that just finished, shows nothing. */
export function botLine(bot: Pick<DirectoryBot, "mood" | "offline">): BotLine {
  if (bot.offline) return "offline";
  switch (bot.mood) {
    case "working":
    case "waiting":
    case "error":
      return bot.mood;
    case "idle":
    case "done":
      return "rest";
  }
}

/** The face stops and fades while what it shows may be out of date. */
export const botFaceIsStale = (bot: Pick<DirectoryBot, "offline" | "fromCache">) =>
  bot.offline || bot.fromCache;

/** The bot's task that moved last: where a tap goes until the bot has a page. */
export function latestBotThread(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId,
  botId: BotId,
): BotThread | null {
  let latest: BotThread | null = null;
  for (const thread of rootBotThreads(botThreads(shells, environmentId, botId))) {
    if (latest === null || thread.updatedAt > latest.updatedAt) latest = thread;
  }
  return latest;
}

const startOfDay = (time: number) => {
  const day = new Date(time);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

/** "10:42" today, then yesterday, the weekday for the last week, the date beyond. */
export function formatBotTime(input: {
  readonly at: string;
  readonly now: number;
  readonly locale: string;
  readonly yesterday: string;
}): string {
  const at = Date.parse(input.at);
  if (Number.isNaN(at)) return "";
  const days = Math.round((startOfDay(input.now) - startOfDay(at)) / 86_400_000);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(input.locale, options).format(at);
  if (days <= 0) return format({ hour: "numeric", minute: "2-digit" });
  if (days === 1) return input.yesterday;
  if (days < 7) return format({ weekday: "short" });
  return format({ day: "numeric", month: "short" });
}
