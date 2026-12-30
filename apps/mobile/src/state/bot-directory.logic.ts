import {
  type BotMood,
  type BotThread,
  botMood,
  botMoodExpiresAt,
  botThreads,
  latestBotMessage,
  needsDecision,
  withoutBotThreads,
} from "@yunoo/client-runtime/state/botStatus";
import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
import type { KnownBots } from "@yunoo/client-runtime/state/automations-by-bot";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { hasUnseenCompletion } from "@yunoo/client-runtime/state/thread-status";
import {
  type BotGroupId,
  type BotId,
  type BotLayout,
  type EnvironmentId,
  isListedThreadLineage,
  type OrchestrationV2LatestVisibleMessageSummary,
  type SpaceId,
} from "@yunoo/contracts";

const NO_LAYOUT: BotLayout = { ungrouped: [], groups: [] };

/** One environment as the directory reads it, in the order of the catalog. */
export interface DirectoryEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Null until the list arrived, from the server or from the cache of an earlier run. */
  readonly bots: ReadonlyArray<ShownBot> | null;
  /** Null until a layout arrived: the bots then keep the order they were made in. */
  readonly layout: BotLayout | null;
  /** The environment is not connected: its bots show what they last were. */
  readonly offline: boolean;
  /** The machine is away (`isEnvironmentAway`), not just still being reached: `offline` is wider. */
  readonly away: boolean;
  /** The bots come from the cache of an earlier run: the server has not sent its list yet. */
  readonly fromCache: boolean;
}

/** The environments a list shows: one, several (the servers of a shared space), or all for null. */
export type EnvironmentSelection = EnvironmentId | ReadonlyArray<EnvironmentId> | null;

export const isSelected = (selection: EnvironmentSelection, environmentId: EnvironmentId) =>
  selection === null ||
  (typeof selection === "string" ? selection === environmentId : selection.includes(environmentId));

/** The bots of every machine in the owner's order, with the machines whose list says which were deleted. */
export const knownBots = (environments: ReadonlyArray<DirectoryEnvironment>): KnownBots => ({
  entries: environments.flatMap(({ environmentId, bots, layout }) => {
    if (bots === null) return [];
    const byId = new Map(bots.map((bot) => [bot.id, bot]));
    const { groups, ungrouped } = completeBotLayout(bots, layout ?? NO_LAYOUT);
    return [...ungrouped, ...groups.flatMap(({ botIds }) => botIds)].flatMap((id) => {
      const bot = byId.get(id);
      return bot === undefined ? [] : [{ environmentId, bot }];
    });
  }),
  read: environments.flatMap(({ bots, environmentId, fromCache }) =>
    bots === null || fromCache ? [] : [environmentId],
  ),
});

export interface DirectoryBot {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly bot: ShownBot;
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
  /** The space the group shows in; the default one of its environment when absent. */
  readonly spaceId?: SpaceId;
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
  bot: ShownBot,
  shells: ReadonlyArray<BotThread>,
  now: number,
): DirectoryBot {
  const own = botThreads(shells, environment.environmentId, bot.id);
  const threads = environment.offline ? own.map(lastKnown) : own;
  const latest = latestBotMessage(threads);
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
  const byId = new Map<BotId, ShownBot>(bots.map((bot) => [bot.id, bot]));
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
      ...(group.spaceId === undefined ? {} : { spaceId: group.spaceId }),
      bots: entries(group.botIds),
    })),
  };
}

const blockBots = (block: DirectoryBlock): ReadonlyArray<DirectoryBot> => [
  ...block.ungrouped,
  ...block.groups.flatMap((group) => group.bots),
];

/**
 * The bots of the chosen environments as blocks in the order of `environments`, each
 * with its ungrouped bots then its groups, as the desktop orders them.
 */
export function buildBotDirectory(input: {
  readonly environments: ReadonlyArray<DirectoryEnvironment>;
  readonly shells: ReadonlyArray<BotThread>;
  readonly selection: EnvironmentSelection;
  readonly now: number;
}): BotDirectory {
  const shown = input.environments.filter(({ environmentId }) =>
    isSelected(input.selection, environmentId),
  );
  const blocks = shown.map((environment) => directoryBlock(environment, input.shells, input.now));
  return {
    blocks,
    showEnvironment: input.environments.length > 1,
    loading: shown.some((environment) => environment.bots === null && !environment.away),
    silent:
      shown.length > 0 &&
      shown.every((environment) => environment.away && (environment.bots ?? []).length === 0)
        ? shown.map((environment) => environment.label)
        : [],
  };
}

export type BotLookup =
  | { readonly status: "loading" }
  | { readonly status: "missing" }
  | { readonly status: "disabled" }
  /** The machine is away and no list of its bots is saved. */
  | { readonly status: "unreachable"; readonly label: string }
  | { readonly status: "found"; readonly entry: DirectoryBot };

/**
 * What a bot's page can show. A bot is only "missing" once the answer is final: the catalog of
 * environments has loaded (a link opened at a cold start comes before it) and the environment's
 * list has arrived.
 */
export function resolveBotLookup(input: {
  readonly environment: DirectoryEnvironment | undefined;
  /** The environment is in the catalog but switched off. */
  readonly disabled: boolean;
  /** The catalog of environments has loaded. */
  readonly ready: boolean;
  readonly botId: BotId;
  readonly shells: ReadonlyArray<BotThread>;
  readonly now: number;
}): BotLookup {
  const { environment } = input;
  if (environment === undefined) {
    if (input.disabled) return { status: "disabled" };
    return input.ready ? { status: "missing" } : { status: "loading" };
  }
  if (environment.bots === null) {
    return environment.away
      ? { status: "unreachable", label: environment.label }
      : { status: "loading" };
  }
  const bot = environment.bots.find((entry) => entry.id === input.botId);
  if (bot !== undefined) {
    return { status: "found", entry: directoryBot(environment, bot, input.shells, input.now) };
  }
  return input.ready ? { status: "missing" } : { status: "loading" };
}

/** Every bot of the directory. */
export function directoryBots(directory: BotDirectory): ReadonlyArray<DirectoryBot> {
  return directory.blocks.flatMap(blockBots);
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
  selection: EnvironmentSelection,
): ReadonlyArray<BotThread> {
  const loaded = environments.every((environment) => environment.bots !== null);
  const bots = loaded
    ? environments.flatMap(({ environmentId, bots }) =>
        (bots ?? []).map((bot) => ({ environmentId, bot })),
      )
    : null;
  return [...listedThreads(withoutBotThreads(shells, bots), selection)].sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
}

/** The threads a list may show: of the chosen environment, neither archived nor deleted nor a subagent's. */
export function listedThreads<T extends BotThread>(
  shells: ReadonlyArray<T>,
  selection: EnvironmentSelection,
): ReadonlyArray<T> {
  return shells.filter(
    (thread) =>
      isSelected(selection, thread.environmentId) &&
      thread.archivedAt === null &&
      thread.deletedAt === null &&
      isListedThreadLineage(thread.lineage),
  );
}
