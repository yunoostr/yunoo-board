import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import { moveBotInLayout } from "@yunoo/client-runtime/state/bots";
import type { BotGroupId, BotId, BotLayout } from "@yunoo/contracts";

/**
 * The layout once a bot goes one row up or down, or null at the end of the bar. Past the end of its
 * list it enters the next one; a folded group is jumped over, since the row would vanish in it.
 */
export function stepBotInLayout(
  layout: BotLayout,
  botId: BotId,
  step: -1 | 1,
  isFolded: (groupId: BotGroupId) => boolean,
): BotLayout | null {
  const lists: ReadonlyArray<{ id: BotGroupId | null; botIds: ReadonlyArray<BotId> }> = [
    { id: null, botIds: layout.ungrouped },
    ...layout.groups.filter((group) => group.botIds.includes(botId) || !isFolded(group.id)),
  ];
  const from = lists.findIndex((list) => list.botIds.includes(botId));
  const list = lists[from];
  if (list === undefined) return null;
  const index = list.botIds.indexOf(botId) + step;
  if (index >= 0 && index < list.botIds.length) {
    return moveBotInLayout(layout, botId, list.id, index);
  }
  const next = lists[from + step];
  if (next === undefined) return null;
  return moveBotInLayout(layout, botId, next.id, step === 1 ? 0 : next.botIds.length);
}

/** Whether two lists hold the very same threads: a thread that changed is a new object. */
export const sameThreads = (left: ReadonlyArray<BotThread>, right: ReadonlyArray<BotThread>) =>
  left === right ||
  (left.length === right.length && left.every((thread, index) => thread === right[index]));
