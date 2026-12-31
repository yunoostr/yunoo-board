import { botLineMessage } from "@yunoo/client-runtime/state/botStatus";
import { completeBotLayout, moveBotInLayout } from "@yunoo/client-runtime/state/bots";
import { type ListedSpace, spaceKey, spaceRefOf } from "@yunoo/client-runtime/state/open-space";
import type { Bot, BotGroupId, BotId, BotLayout, EnvironmentId } from "@yunoo/contracts";

import {
  type BotsListItem,
  buildBotsListItems,
  type WithoutBotSection,
} from "../../features/bots/bots-list.logic";
import type { MessageResolver } from "../../i18n/messages";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import type { PendingNewTask } from "../../state/pending-new-tasks-model";
import type { SpaceDirectory } from "../spaces/spaces.logic";

interface AwayMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export type DiscussionItem =
  | BotsListItem
  /** Where the new design moved things, until it is read. */
  | { readonly type: "new-design"; readonly key: string }
  /** A machine short of memory, disk or processor. */
  | { readonly type: "pressure"; readonly key: string }
  /** One machine that does not answer, or all of them once they are many. */
  | { readonly type: "away"; readonly key: string; readonly machines: ReadonlyArray<AwayMachine> }
  /** The title of a space, above its bots. */
  | { readonly type: "space"; readonly key: string; readonly space: ListedSpace };

const MAX_SEPARATE_MACHINES = 2;

/** The list with the notices above it; a search shows only what it found. */
export function discussionItems(input: {
  readonly items: ReadonlyArray<DiscussionItem>;
  readonly newDesignNote: boolean;
  readonly pressure: boolean;
  readonly away: ReadonlyArray<AwayMachine>;
  readonly searching: boolean;
}): ReadonlyArray<DiscussionItem> {
  if (input.searching) return input.items;
  const { away } = input;
  const rows: ReadonlyArray<DiscussionItem> =
    away.length > MAX_SEPARATE_MACHINES
      ? [{ type: "away", key: "away", machines: away }]
      : away.map((machine) => ({
          type: "away",
          key: `away:${machine.environmentId}`,
          machines: [machine],
        }));
  return [
    ...(input.newDesignNote ? [{ type: "new-design", key: "new-design" } as const] : []),
    ...(input.pressure ? [{ type: "pressure", key: "pressure" } as const] : []),
    ...rows,
    ...input.items,
  ];
}

const isOfBots = (item: BotsListItem) => item.type === "bot" || item.type === "group";

/** The bots of each space under its title, then what the list has besides them. */
export function itemsBySpace(
  directory: SpaceDirectory,
  collapsedGroups: ReadonlySet<string>,
  without: WithoutBotSection,
): ReadonlyArray<DiscussionItem> {
  const items = buildBotsListItems(directory, collapsedGroups, without);
  const blocksOf = new Map<string, SpaceDirectory["blocks"]>();
  for (const block of directory.blocks) {
    const key = spaceKey(spaceRefOf(block.space));
    blocksOf.set(key, [...(blocksOf.get(key) ?? []), block]);
  }
  return [
    // A space that several machines hold has a block for each: one title for them all.
    ...[...blocksOf].flatMap(([key, blocks]): ReadonlyArray<DiscussionItem> => {
      const rows = buildBotsListItems({ ...directory, blocks }, collapsedGroups).filter(isOfBots);
      const space = blocks[0]?.space;
      return rows.length === 0 || space === undefined
        ? []
        : [{ type: "space", key: `space:${key}`, space }, ...rows];
    }),
    ...items.filter((item) => !isOfBots(item)),
  ];
}

/** The bot a task that is not sent yet is written to. */
export const botIdOfTask = (task: PendingNewTask): BotId | undefined =>
  task.kind === "draft" ? task.draft.project?.botId : task.creation.botId;

/** The list, with what is not sent yet to a bot under the bots: that is no thread without one. */
export function withBotTasks(
  without: WithoutBotSection,
  build: (without: WithoutBotSection) => ReadonlyArray<DiscussionItem>,
): ReadonlyArray<DiscussionItem> {
  const toBots = without.pending.filter((task) => botIdOfTask(task) !== undefined);
  if (toBots.length === 0) return build(without);
  const items = build({
    ...without,
    pending: without.pending.filter((task) => !toBots.includes(task)),
  });
  const below = items.findIndex(({ type }) => type === "threads-header" || type === "no-threads");
  const at = below === -1 ? items.length : below;
  return [
    ...items.slice(0, at),
    ...toBots.map((task) => ({ type: "pending" as const, key: `pending:${task.key}`, task })),
    ...items.slice(at),
  ];
}

/** What a bot last said, or its role; its face says its state, so no word does. */
export function discussionLine(
  entry: DirectoryBot,
  place: string | null,
  resolve?: MessageResolver,
): string {
  const message = botLineMessage(
    { message: entry.latestMessage, role: entry.bot.role, hasLead: false },
    resolve,
  );
  return [place ?? "", message].filter(Boolean).join(" · ");
}

/** Whether two readings of a bot draw the same row: the directory is rebuilt at each word written. */
export function sameDiscussion(left: DirectoryBot, right: DirectoryBot): boolean {
  return (
    left === right ||
    (left.environmentId === right.environmentId &&
      left.environmentLabel === right.environmentLabel &&
      left.bot === right.bot &&
      left.mood === right.mood &&
      left.latestMessage?.text === right.latestMessage?.text &&
      left.latestMessage?.at === right.latestMessage?.at &&
      left.activityAt === right.activityAt &&
      left.unread === right.unread &&
      left.waiting?.count === right.waiting?.count &&
      left.offline === right.offline &&
      left.away === right.away &&
      left.fromCache === right.fromCache)
  );
}

/** The group a bot is in, or null. */
export const groupOf = (layout: BotLayout, botId: BotId): BotGroupId | null =>
  layout.groups.find((group) => group.botIds.includes(botId))?.id ?? null;

/** The layout with the bot last in a group, or last outside any for null; null when it is there already. */
export function putInGroup(
  bots: ReadonlyArray<Pick<Bot, "id">>,
  layout: BotLayout,
  botId: BotId,
  groupId: BotGroupId | null,
): BotLayout | null {
  if (groupOf(layout, botId) === groupId) return null;
  if (groupId !== null && !layout.groups.some((group) => group.id === groupId)) return null;
  return moveBotInLayout(completeBotLayout(bots, layout), botId, groupId, Infinity);
}
