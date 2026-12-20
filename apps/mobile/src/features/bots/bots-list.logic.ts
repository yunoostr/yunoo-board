import * as DateTime from "effect/DateTime";
import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import {
  deriveThreadListShelves,
  partitionThreadList,
} from "@yunoo/client-runtime/state/thread-list";
import type { EnvironmentThreadSearchMatch } from "@yunoo/client-runtime/state/thread-search";
import type { EnvironmentId, ProjectId } from "@yunoo/contracts";

import {
  type BotDirectory,
  type DirectoryBot,
  directoryBots,
} from "../../state/bot-directory.logic";
import { scopedProjectKey } from "../../lib/scopedEntities";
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
  | {
      readonly type: "thread";
      readonly key: string;
      readonly thread: BotThread;
      /** The bot the thread belongs to; a search shows its face, the list has none to show. */
      readonly bot: DirectoryBot | null;
      /** Set on a thread a search listed for its messages: the excerpt, and the message to open. */
      readonly match: EnvironmentThreadSearchMatch | null;
    }
  | { readonly type: "pending"; readonly key: string; readonly task: PendingNewTask }
  | {
      readonly type: "show-more";
      readonly key: string;
      readonly hiddenCount: number;
      readonly state: "loading" | "failed" | null;
    }
  | { readonly type: "no-threads"; readonly key: string; readonly project: string }
  | {
      readonly type: "no-results";
      readonly key: string;
      readonly query: string;
      readonly status: BotsSearch["status"];
    };

/** What the folded state of the threads without a bot is saved under, next to the groups'. */
export const WITHOUT_BOT_COLLAPSE_KEY = "threads-without-bot";

/** The threads no bot owns, and the tasks still waiting to be sent, as the bottom section. */
export interface WithoutBotSection {
  /** Pinned first, then the newest; settled ones only as far as "Show more" has gone. */
  readonly threads: ReadonlyArray<BotThread>;
  readonly pending: ReadonlyArray<PendingNewTask>;
  readonly collapsed: boolean;
  readonly projectTitle: (environmentId: EnvironmentId, projectId: ProjectId) => string | null;
  /** Settled threads beyond the ones listed, which "Show more" loads. */
  readonly hiddenSettledCount: number;
  readonly olderState: "loading" | "failed" | null;
  /** The title of the project the list is narrowed to, or null for every project. */
  readonly filteredProject: string | null;
}

const NO_SECTION: WithoutBotSection = {
  threads: [],
  pending: [],
  collapsed: false,
  projectTitle: () => null,
  hiddenSettledCount: 0,
  olderState: null,
  filteredProject: null,
};

/** When a thread last moved as its row says it: its last message, else the thread itself. */
export function threadActivityAt(thread: BotThread): string {
  const message = thread.source.latestVisibleMessage;
  return message === null ? thread.updatedAt : DateTime.formatIso(message.updatedAt);
}

/** The items of the projects the list is narrowed to (`environment:project` keys); null keeps all. */
export function inProjects<T extends { environmentId: EnvironmentId; projectId: ProjectId }>(
  items: ReadonlyArray<T>,
  projectKeys: ReadonlySet<string> | null,
): ReadonlyArray<T> {
  return projectKeys === null
    ? items
    : items.filter((item) => projectKeys.has(scopedProjectKey(item.environmentId, item.projectId)));
}

/** What the header's search found: the threads, bot threads included, best match first. */
export interface BotsSearch {
  readonly query: string;
  /** The server is still reading messages, or failed to. */
  readonly status: "searching" | "failed" | "done";
  readonly results: ReadonlyArray<{
    readonly thread: BotThread;
    readonly match: EnvironmentThreadSearchMatch | null;
  }>;
  /** The bot of a thread, by scoped thread key; a thread without a bot has none. */
  readonly botOf: (thread: BotThread) => DirectoryBot | null;
}

/**
 * The threads without a bot as a messenger lists them: pinned first, then the newest on top
 * whatever their state. Settled ones come in pages, so none is out of reach: `hiddenSettledCount`
 * is what "Show more" still holds.
 */
export function orderWithoutBotThreads(input: {
  readonly threads: ReadonlyArray<BotThread>;
  readonly now: string;
  readonly settlementEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys: ReadonlySet<string>;
  readonly settledLimit: number;
  readonly isListedSettled?: (thread: BotThread) => boolean;
  readonly unloadedSettledCount?: number;
}) {
  const parts = partitionThreadList({
    threads: input.threads,
    now: input.now,
    settlementEnvironmentIds: input.settlementEnvironmentIds,
    snoozeEnvironmentIds: input.snoozeEnvironmentIds,
    queuedThreadKeys: input.queuedThreadKeys,
  });
  const shelves = deriveThreadListShelves({
    workingThreads: [],
    snoozedThreads: parts.snoozedThreads,
    settledThreads: parts.settledThreads,
    workingShelfExpanded: true,
    snoozedShelfExpanded: true,
    settledShelfExpanded: true,
    workingRouteThreadKey: null,
    parkedRouteThreadKey: null,
    settledLimit: input.settledLimit,
    isListedSettled: input.isListedSettled,
    unloadedSettledCount: input.unloadedSettledCount,
  });
  const newest = [
    ...parts.activeThreads,
    ...shelves.visibleSnoozedThreads,
    ...shelves.visibleSettledThreads,
  ].sort((left, right) => threadActivityAt(right).localeCompare(threadActivityAt(left)));
  return {
    threads: [...parts.pinnedThreads, ...newest],
    listedSettledThreads: shelves.listedSettledThreads,
    hiddenSettledCount: shelves.hiddenSettledCount,
  };
}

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

const threadItem = (
  thread: BotThread,
  bot: DirectoryBot | null = null,
  match: EnvironmentThreadSearchMatch | null = null,
): BotsListItem => ({
  type: "thread",
  key: `thread:${thread.environmentId}:${thread.id}`,
  thread,
  bot,
  match,
});

function sectionItems(input: {
  readonly threads: ReadonlyArray<BotsListItem>;
  readonly pending: ReadonlyArray<PendingNewTask>;
  readonly hiddenSettledCount: number;
  readonly olderState: "loading" | "failed" | null;
  readonly collapsed: boolean;
  readonly searching: boolean;
}): Array<BotsListItem> {
  const count = input.threads.length + input.pending.length + input.hiddenSettledCount;
  if (count === 0) return [];
  const collapsed = input.collapsed && !input.searching;
  const items: Array<BotsListItem> = [
    { type: "threads-header", key: "threads-header", count, collapsed, searching: input.searching },
  ];
  if (collapsed) return items;
  for (const task of input.pending) {
    items.push({ type: "pending", key: `pending:${task.key}`, task });
  }
  items.push(...input.threads);
  if (input.hiddenSettledCount > 0) {
    items.push({
      type: "show-more",
      key: "show-more",
      hiddenCount: input.hiddenSettledCount,
      state: input.olderState,
    });
  }
  return items;
}

/**
 * The rows of the Bots tab: the featured bot, each environment's bots and groups, then the threads
 * without a bot. With a search: the bots that match by name or role, then every thread it found,
 * those of a bot included; the groups and the folded state do not apply.
 */
export function buildBotsListItems(
  directory: BotDirectory,
  collapsedGroups: ReadonlySet<string>,
  without: WithoutBotSection = NO_SECTION,
  search: BotsSearch | null = null,
): ReadonlyArray<BotsListItem> {
  const terms = search === null ? [] : searchTerms(search.query);
  if (search === null || terms.length === 0) {
    const threads = without.threads.map((thread) => threadItem(thread));
    const section = sectionItems({ ...without, threads, searching: false });
    return [
      ...browseItems(directory, collapsedGroups),
      ...(section.length === 0 && without.filteredProject !== null
        ? [{ type: "no-threads" as const, key: "no-threads", project: without.filteredProject }]
        : section),
    ];
  }
  const bots = directoryBots(directory).filter((entry) =>
    matches(terms, [entry.bot.name, entry.bot.role]),
  );
  const threads = search.results.map(({ thread, match }) =>
    threadItem(thread, search.botOf(thread), match),
  );
  const pending = without.pending.filter((task) =>
    matches(terms, [task.title, without.projectTitle(task.environmentId, task.projectId)]),
  );
  const items: Array<BotsListItem> = [
    ...bots.map((bot): BotsListItem => ({ type: "bot", key: botKey(bot), bot })),
    ...sectionItems({
      threads,
      pending,
      hiddenSettledCount: 0,
      olderState: null,
      collapsed: false,
      searching: true,
    }),
  ];
  return items.length > 0
    ? items
    : [
        {
          type: "no-results",
          key: "no-results",
          query: search.query.trim(),
          status: search.status,
        },
      ];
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
