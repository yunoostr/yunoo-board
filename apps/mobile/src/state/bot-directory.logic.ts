import {
  type BotMood,
  type BotThread,
  botMood,
  botMoodExpiresAt,
  botThreads,
  needsDecision,
  withoutBotThreads,
} from "@yunoo/client-runtime/state/botStatus";
import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
import { hasUnseenCompletion } from "@yunoo/client-runtime/state/thread-status";
import {
  type Bot,
  type BotGroupId,
  type BotId,
  type BotLayout,
  type EnvironmentId,
  isListedThreadLineage,
  type OrchestrationV2LatestVisibleMessageSummary,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";

const NO_LAYOUT: BotLayout = { ungrouped: [], groups: [] };

/** One environment as the directory reads it, in the order of the catalog. */
export interface DirectoryEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Null until the list arrived, from the server or from the cache of an earlier run. */
  readonly bots: ReadonlyArray<Bot> | null;
  /** Null until a layout arrived: the bots then keep the order they were made in. */
  readonly layout: BotLayout | null;
  /** The environment is not connected: its bots show what they last were. */
  readonly offline: boolean;
  /** The machine is away (`isEnvironmentAway`), not just still being reached: `offline` is wider. */
  readonly away: boolean;
  /** The bots come from the cache of an earlier run: the server has not sent its list yet. */
  readonly fromCache: boolean;
}

export interface DirectoryBot {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly bot: Bot;
  readonly mood: BotMood;
  /** When `mood` lapses (epoch ms), or null; the reader re-reads the directory then. */
  readonly moodExpiresAt: number | null;
  readonly latestMessage: {
    readonly text: string;
    readonly role: OrchestrationV2LatestVisibleMessageSummary["role"];
    readonly at: string;
  } | null;
  /** When any thread of the bot last moved; what the list shows while no message preview exists. */
  readonly activityAt: string | null;
  readonly unread: boolean;
  /** The threads of the bot that wait for a decision; null when none does. */
  readonly waiting: { readonly count: number } | null;
  /** Not connected: the row is faded and its face still. */
  readonly offline: boolean;
  /** The machine is away, which is what the row says; a machine still being reached is not. */
  readonly away: boolean;
  /** Shown from the cache of an earlier run, even while the environment is connected. */
  readonly fromCache: boolean;
}

export interface DirectoryGroup {
  readonly id: BotGroupId;
  readonly name: string;
  readonly bots: ReadonlyArray<DirectoryBot>;
}

export interface DirectoryBlock {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly offline: boolean;
  readonly ungrouped: ReadonlyArray<DirectoryBot>;
  readonly groups: ReadonlyArray<DirectoryGroup>;
}

export interface BotDirectory {
  readonly blocks: ReadonlyArray<DirectoryBlock>;
  /** The first bot of the first block, taken out of its section. */
  readonly featuredBot: DirectoryBot | null;
  /** Several environments are connected, so each bot names its own. */
  readonly showEnvironment: boolean;
  /** A shown environment that answers has no list yet, from the server or the cache. */
  readonly loading: boolean;
  /**
   * The names of the shown machines when every one is away and has no bots to show, so the
   * list is empty because nothing answers; empty otherwise.
   */
  readonly silent: ReadonlyArray<string>;
}

/** A thread of a disconnected environment keeps the state it was last seen in. */
export const lastKnown = (thread: BotThread): BotThread =>
  thread.connectionPhase === undefined ? thread : { ...thread, connectionPhase: undefined };

export function directoryBot(
  environment: Pick<
    DirectoryEnvironment,
    "environmentId" | "label" | "offline" | "away" | "fromCache"
  >,
  bot: Bot,
  shells: ReadonlyArray<BotThread>,
  now: number,
): DirectoryBot {
  const own = botThreads(shells, environment.environmentId, bot.id);
  const threads = environment.offline ? own.map(lastKnown) : own;
  let latest: DirectoryBot["latestMessage"] = null;
  for (const thread of threads) {
    const message = thread.source.latestVisibleMessage;
    if (message === null) continue;
    const at = DateTime.formatIso(message.updatedAt);
    if (latest === null || at > latest.at) latest = { text: message.text, role: message.role, at };
  }
  let activityAt: string | null = null;
  for (const thread of threads) {
    if (activityAt === null || thread.updatedAt > activityAt) activityAt = thread.updatedAt;
  }
  const decisions = threads.filter(needsDecision).length;
  return {
    environmentId: environment.environmentId,
    environmentLabel: environment.label,
    bot,
    mood: botMood(threads, now),
    moodExpiresAt: botMoodExpiresAt(threads, now),
    latestMessage: latest,
    activityAt,
    unread: threads.some(hasUnseenCompletion),
    waiting: decisions > 0 ? { count: decisions } : null,
    offline: environment.offline,
    away: environment.away,
    fromCache: environment.fromCache,
  };
}

function directoryBlock(
  environment: DirectoryEnvironment,
  shells: ReadonlyArray<BotThread>,
  now: number,
): DirectoryBlock {
  const bots = environment.bots ?? [];
  const byId = new Map<BotId, Bot>(bots.map((bot) => [bot.id, bot]));
  const layout = completeBotLayout(bots, environment.layout ?? NO_LAYOUT);
  const entries = (ids: ReadonlyArray<BotId>) =>
    ids.flatMap((id) => {
      const bot = byId.get(id);
      return bot === undefined ? [] : [directoryBot(environment, bot, shells, now)];
    });
  return {
    environmentId: environment.environmentId,
    label: environment.label,
    offline: environment.offline,
    ungrouped: entries(layout.ungrouped),
    groups: layout.groups.map((group) => ({
      id: group.id,
      name: group.name,
      bots: entries(group.botIds),
    })),
  };
}

const blockBots = (block: DirectoryBlock): ReadonlyArray<DirectoryBot> => [
  ...block.ungrouped,
  ...block.groups.flatMap((group) => group.bots),
];

/**
 * The bots of the chosen environment (null: all) as blocks in the order of `environments`, each
 * with its ungrouped bots then its groups, as the desktop orders them. The first bot of the first
 * block that has one is the featured bot and leaves its section.
 */
export function buildBotDirectory(input: {
  readonly environments: ReadonlyArray<DirectoryEnvironment>;
  readonly shells: ReadonlyArray<BotThread>;
  readonly selection: EnvironmentId | null;
  readonly now: number;
}): BotDirectory {
  const shown = input.environments.filter(
    (environment) => input.selection === null || environment.environmentId === input.selection,
  );
  const blocks = shown.map((environment) => directoryBlock(environment, input.shells, input.now));
  const featuredBot = blocks.flatMap(blockBots)[0] ?? null;
  return {
    blocks:
      featuredBot === null
        ? blocks
        : blocks.map((block) => ({
            ...block,
            ungrouped: block.ungrouped.filter((entry) => entry !== featuredBot),
            groups: block.groups.map((group) => ({
              ...group,
              bots: group.bots.filter((entry) => entry !== featuredBot),
            })),
          })),
    featuredBot,
    showEnvironment: input.environments.length > 1,
    loading: shown.some((environment) => environment.bots === null && !environment.away),
    silent:
      shown.length > 0 &&
      shown.every((environment) => environment.away && (environment.bots ?? []).length === 0)
        ? shown.map((environment) => environment.label)
        : [],
  };
}

/** Every bot of the directory, the featured one included. */
export function directoryBots(directory: BotDirectory): ReadonlyArray<DirectoryBot> {
  return [
    ...(directory.featuredBot === null ? [] : [directory.featuredBot]),
    ...directory.blocks.flatMap(blockBots),
  ];
}

/** The earliest moment a mood in the list lapses, or null when none will. */
export function nextMoodExpiry(bots: ReadonlyArray<Pick<DirectoryBot, "moodExpiresAt">>) {
  const expiries = bots.flatMap((bot) => (bot.moodExpiresAt === null ? [] : [bot.moodExpiresAt]));
  return expiries.length === 0 ? null : Math.min(...expiries);
}

/**
 * The listed threads that no bot owns, newest first. Until every environment has bots to show,
 * live or cached, the threads that name a bot stay hidden and workers are not yet filed under theirs.
 */
export function threadsWithoutBot(
  shells: ReadonlyArray<BotThread>,
  environments: ReadonlyArray<Pick<DirectoryEnvironment, "environmentId" | "bots">>,
  selection: EnvironmentId | null,
): ReadonlyArray<BotThread> {
  const loaded = environments.every((environment) => environment.bots !== null);
  const bots = loaded
    ? environments.flatMap(({ environmentId, bots }) =>
        (bots ?? []).map((bot) => ({ environmentId, bot })),
      )
    : null;
  return withoutBotThreads(shells, bots)
    .filter(
      (thread) =>
        (selection === null || thread.environmentId === selection) &&
        thread.archivedAt === null &&
        thread.deletedAt === null &&
        isListedThreadLineage(thread.lineage),
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}
