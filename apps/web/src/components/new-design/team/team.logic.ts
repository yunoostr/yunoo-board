import {
  type BotThread,
  botThreads,
  latestBotMessage,
  rootBotThreads,
  summarizeBotThreads,
} from "@yunoo/client-runtime/state/botStatus";
import type { BotLayoutStatus } from "@yunoo/client-runtime/state/bots";
import {
  botListsOfSpaces,
  type ListedSpace,
  spaceKey,
  spaceRefOf,
  type SpaceView,
  wholeBotLayout,
} from "@yunoo/client-runtime/state/open-space";
import type { Bot, BotGroup, BotGroupId, BotLayout, EnvironmentId } from "@yunoo/contracts";

export type TeamTab = "all" | "working" | "waiting";
export type TeamSort = "order" | "activity" | "name";

interface MachineLayout {
  readonly environmentId: EnvironmentId;
  readonly layout: BotLayout;
  /** False until the server has sent what it saved: a change would start from an older order. */
  readonly loaded: boolean;
  readonly status: BotLayoutStatus;
}

/** The order and groups of one machine, or of one of its spaces, with what may be done to them. */
export interface TeamLayout extends MachineLayout {
  readonly key: string;
  /** Null while there is only one space. */
  readonly space: ListedSpace | null;
  /** Other machines hold a part of the space too: this one has to be named. */
  readonly isPart: boolean;
  /** The machine's order, to save, once this one became `layout`. */
  readonly whole: (layout: BotLayout) => BotLayout;
}

/** What the page lists: the open space, or every one under "All". */
export function teamLayouts(
  view: SpaceView,
  machines: ReadonlyArray<MachineLayout>,
): ReadonlyArray<TeamLayout> {
  if (view.spaces.length < 2) {
    return machines.map((machine) => ({
      ...machine,
      key: machine.environmentId,
      space: null,
      isPart: false,
      whole: (layout) => layout,
    }));
  }
  return botListsOfSpaces(view, machines).map((list) => ({
    key: `${spaceKey(spaceRefOf(list.space))}:${list.environmentId}`,
    space: list.space,
    isPart: list.space.parts.length > 1,
    environmentId: list.environmentId,
    layout: list.layout,
    loaded: list.loaded,
    status: list.status,
    whole: (layout) => wholeBotLayout(list, layout),
  }));
}

/** One group of one machine; a null `groupId` is its bots without a group. */
export interface TeamPlace {
  readonly environmentId: EnvironmentId;
  readonly groupId: BotGroupId | null;
}

export interface TeamBot {
  readonly bot: Bot;
  readonly threads: ReadonlyArray<BotThread>;
  /** Its threads as its page counts them: neither its chat nor what a thread opened. */
  readonly threadCount: number;
  readonly working: boolean;
  /** How many of its threads wait for the person. */
  readonly decisions: number;
  readonly message: ReturnType<typeof latestBotMessage>;
  /** When it last did something, or null for a bot that never did. */
  readonly lastAt: string | null;
}

export interface TeamSection {
  readonly group: BotGroup | null;
  readonly bots: ReadonlyArray<TeamBot>;
}

/** The bot's threads that have a row on its page: its chat opens from "Message". */
export const listedBotThreads = (
  threads: ReadonlyArray<BotThread>,
  bot: Pick<Bot, "mainThreadId">,
) => rootBotThreads(threads).filter((thread) => thread.id !== bot.mainThreadId);

export function teamBot(
  shells: ReadonlyArray<BotThread>,
  environmentId: EnvironmentId,
  bot: Bot,
): TeamBot {
  const threads = botThreads(shells, environmentId, bot.id);
  const { running, needsDecision } = summarizeBotThreads(threads);
  const latest = latestBotMessage(threads);
  return {
    bot,
    threads,
    threadCount: listedBotThreads(threads, bot).length,
    working: running > 0,
    decisions: needsDecision,
    message: latest,
    lastAt: threads.reduce<string | null>(
      (newest, thread) =>
        newest === null || thread.updatedAt > newest ? thread.updatedAt : newest,
      latest?.at ?? null,
    ),
  };
}

export const isInTab = (entry: Pick<TeamBot, "working" | "decisions">, tab: TeamTab) =>
  tab === "all" || (tab === "working" ? entry.working : entry.decisions > 0);

/** The groups in the owner's order, then the bots in none. */
export function teamSections(
  layout: BotLayout,
  bots: ReadonlyMap<string, TeamBot>,
): ReadonlyArray<TeamSection> {
  const known = (ids: ReadonlyArray<string>) => ids.flatMap((id) => bots.get(id) ?? []);
  return [
    ...layout.groups.map((group) => ({ group, bots: known(group.botIds) })),
    { group: null, bots: known(layout.ungrouped) },
  ];
}

/** A section's bots in the chosen order. `order` is the owner's own, which the section has. */
export function sortTeamBots(
  bots: ReadonlyArray<TeamBot>,
  sort: TeamSort,
  locale: string,
): ReadonlyArray<TeamBot> {
  if (sort === "order") return bots;
  if (sort === "name") {
    return bots.toSorted((left, right) => left.bot.name.localeCompare(right.bot.name, locale));
  }
  return bots.toSorted((left, right) => (right.lastAt ?? "").localeCompare(left.lastAt ?? ""));
}

/** The group one place up or down; the same layout at either end. */
export function stepBotGroup(layout: BotLayout, id: BotGroupId, step: -1 | 1): BotLayout {
  const from = layout.groups.findIndex((group) => group.id === id);
  const group = layout.groups[from];
  const other = layout.groups[from + step];
  if (group === undefined || other === undefined) return layout;
  return {
    ...layout,
    groups: layout.groups.map((entry, index) =>
      index === from ? other : index === from + step ? group : entry,
    ),
  };
}
