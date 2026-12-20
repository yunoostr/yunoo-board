import { type BotThread, botThreads, rootBotThreads } from "@yunoo/client-runtime/state/botStatus";
import type { BotId, EnvironmentId, ProjectId } from "@yunoo/contracts";

import {
  type BotDirectory,
  type DirectoryBot,
  directoryBots,
} from "../../state/bot-directory.logic";
import type { PendingNewTask } from "../../state/pending-new-tasks-model";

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
  | { readonly type: "empty"; readonly key: string }
  | {
      readonly type: "threads-header";
      readonly key: string;
      readonly count: number;
      readonly collapsed: boolean;
      /** A search lists the matches whatever was folded, so the heading has nothing to fold. */
      readonly searching: boolean;
    }
  | { readonly type: "thread"; readonly key: string; readonly thread: BotThread }
  | { readonly type: "pending"; readonly key: string; readonly task: PendingNewTask }
  | { readonly type: "no-results"; readonly key: string; readonly query: string };

/** What the folded state of the threads without a bot is saved under, next to the groups'. */
export const WITHOUT_BOT_COLLAPSE_KEY = "threads-without-bot";

/** The threads no bot owns, and the tasks still waiting to be sent, as the bottom section. */
export interface WithoutBotSection {
  readonly threads: ReadonlyArray<BotThread>;
  readonly pending: ReadonlyArray<PendingNewTask>;
  readonly collapsed: boolean;
  readonly projectTitle: (environmentId: EnvironmentId, projectId: ProjectId) => string | null;
}

const NO_SECTION: WithoutBotSection = {
  threads: [],
  pending: [],
  collapsed: false,
  projectTitle: () => null,
};

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** The words of a query, folded; a row matches when each word is in one of its fields. */
export const searchTerms = (query: string) => fold(query).split(/\s+/).filter(Boolean);

const matches = (terms: ReadonlyArray<string>, fields: ReadonlyArray<string | null>) => {
  const haystack = fold(fields.filter((field) => field !== null).join("\n"));
  return terms.every((term) => haystack.includes(term));
};

const botKey = (bot: DirectoryBot) => `${bot.environmentId}:${bot.bot.id}`;

/** What a group's folded state is saved under: group ids are only unique inside one environment. */
export const groupCollapseKey = (environmentId: EnvironmentId, groupId: string) =>
  `${environmentId}:${groupId}`;

function browseItems(
  directory: BotDirectory,
  collapsedGroups: ReadonlySet<string>,
): Array<BotsListItem> {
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

function sectionItems(
  threads: ReadonlyArray<BotThread>,
  pending: ReadonlyArray<PendingNewTask>,
  collapsed: boolean,
  searching: boolean,
): Array<BotsListItem> {
  if (threads.length + pending.length === 0) return [];
  const items: Array<BotsListItem> = [
    {
      type: "threads-header",
      key: "threads-header",
      count: threads.length + pending.length,
      collapsed: collapsed && !searching,
      searching,
    },
  ];
  if (collapsed && !searching) return items;
  for (const task of pending) items.push({ type: "pending", key: `pending:${task.key}`, task });
  for (const thread of threads) {
    items.push({ type: "thread", key: `thread:${thread.environmentId}:${thread.id}`, thread });
  }
  return items;
}

/**
 * The rows of the Bots tab: the featured bot, each environment's bots and groups, then the threads
 * without a bot. With a query: the bots that match by name or role, then the threads by title or
 * project; the groups and the folded state do not apply.
 */
export function buildBotsListItems(
  directory: BotDirectory,
  collapsedGroups: ReadonlySet<string>,
  without: WithoutBotSection = NO_SECTION,
  query = "",
): ReadonlyArray<BotsListItem> {
  const terms = searchTerms(query);
  if (terms.length === 0) {
    return [
      ...browseItems(directory, collapsedGroups),
      ...sectionItems(without.threads, without.pending, without.collapsed, false),
    ];
  }
  const bots = directoryBots(directory).filter((entry) =>
    matches(terms, [entry.bot.name, entry.bot.role]),
  );
  const threads = without.threads.filter((thread) =>
    matches(terms, [thread.title, without.projectTitle(thread.environmentId, thread.projectId)]),
  );
  const pending = without.pending.filter((task) =>
    matches(terms, [task.title, without.projectTitle(task.environmentId, task.projectId)]),
  );
  const items: Array<BotsListItem> = [
    ...bots.map((bot): BotsListItem => ({ type: "bot", key: botKey(bot), bot })),
    ...sectionItems(threads, pending, false, true),
  ];
  return items.length > 0
    ? items
    : [{ type: "no-results", key: "no-results", query: query.trim() }];
}

export type BotLine = "working" | "waiting" | "error" | "offline" | "rest";

/** What leads the second line of a row; a resting bot, or one that just finished, shows nothing. */
export function botLine(bot: Pick<DirectoryBot, "mood" | "away">): BotLine {
  if (bot.away) return "offline";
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
