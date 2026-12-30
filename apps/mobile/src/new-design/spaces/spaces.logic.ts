import {
  botListsOfSpaces,
  type ListedSpace,
  type SpaceView,
} from "@yunoo/client-runtime/state/open-space";
import type { SpaceId } from "@yunoo/contracts";

import type { BotDirectory, DirectoryBlock, DirectoryBot } from "../../state/bot-directory.logic";

/** The ids of a machine's spaces once `space` goes one place up or down; null past the end. */
export function movedSpaceIds(
  spaces: ReadonlyArray<ListedSpace>,
  space: ListedSpace,
  by: -1 | 1,
): ReadonlyArray<SpaceId> | null {
  const ids = spaces
    .filter((entry) => entry.environmentId === space.environmentId)
    .map((entry) => entry.id);
  const from = ids.indexOf(space.id);
  const next = ids[from + by];
  if (from === -1 || next === undefined) return null;
  return ids.map((id, index) => (index === from ? next : index === from + by ? space.id : id));
}

/** What is wrong with the name of a space, or null. */
export function spaceNameProblem(
  name: string,
  others: ReadonlyArray<ListedSpace>,
  optional: boolean,
): "taken" | "missing" | null {
  if (name === "") return optional ? null : "missing";
  const same = name.toLocaleLowerCase();
  return others.some((space) => space.name.trim().toLocaleLowerCase() === same) ? "taken" : null;
}

/** Whether another space has the same name, on another machine. */
export const isNamedTwice = (spaces: ReadonlyArray<ListedSpace>, space: ListedSpace) =>
  spaces.some((other) => other !== space && other.name === space.name);

/** The bots of the open space, in the order it shows them; one block per space under "All". */
export function directoryOfSpaces(view: SpaceView, directory: BotDirectory): BotDirectory {
  const lists = directory.blocks.map((block) => ({
    environmentId: block.environmentId,
    block,
    layout: {
      ungrouped: block.ungrouped.map(({ bot }) => bot.id),
      groups: block.groups.map(({ bots, ...group }) => ({
        ...group,
        botIds: bots.map(({ bot }) => bot.id),
      })),
    },
  }));
  return {
    ...directory,
    blocks: botListsOfSpaces(view, lists).map(({ block, layout }): DirectoryBlock => {
      const byId = new Map(
        [...block.ungrouped, ...block.groups.flatMap(({ bots }) => bots)].map((entry) => [
          entry.bot.id,
          entry,
        ]),
      );
      const entries = (ids: ReadonlyArray<DirectoryBot["bot"]["id"]>) =>
        ids.flatMap((id) => byId.get(id) ?? []);
      return {
        ...block,
        ungrouped: entries(layout.ungrouped),
        groups: layout.groups.map(({ botIds, ...group }) => ({ ...group, bots: entries(botIds) })),
      };
    }),
  };
}
