import { completeBotLayout, moveBotInLayout } from "@yunoo/client-runtime/state/bots";
import type { Bot, BotGroupId, BotId, BotLayout, EnvironmentId } from "@yunoo/contracts";

/** A connected environment New bot can offer, and whether this session may create a bot there. */
export interface BotCreationOption {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly canCreate: boolean;
}

/**
 * Where New bot creates: the environment the user picked while it still allows it, else the one
 * the Bots tab shows, else the first that allows it. Null when none does.
 */
export function resolveCreationEnvironmentId(
  options: ReadonlyArray<BotCreationOption>,
  chosen: EnvironmentId | null,
  selection: EnvironmentId | null,
): EnvironmentId | null {
  const allowed = options.filter((option) => option.canCreate);
  return (
    [chosen, selection].find((id) => allowed.some((option) => option.environmentId === id)) ??
    allowed[0]?.environmentId ??
    null
  );
}

/** The layout with a new bot last in its group, or last of the ungrouped for a null group. */
export function layoutWithNewBot(
  bots: ReadonlyArray<Pick<Bot, "id">>,
  layout: BotLayout,
  botId: BotId,
  groupId: BotGroupId | null,
): BotLayout {
  const complete = completeBotLayout(
    [...bots.filter((bot) => bot.id !== botId), { id: botId }],
    layout,
  );
  const group = complete.groups.find((entry) => entry.id === groupId);
  return moveBotInLayout(
    complete,
    botId,
    groupId,
    groupId === null ? complete.ungrouped.length : (group?.botIds.length ?? 0),
  );
}
