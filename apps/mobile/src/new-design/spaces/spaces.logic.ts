import {
  botListsOfSpaces,
  type ListedSpace,
  sameSpace,
  type SpaceRef,
  spaceRefOf,
  type SpaceView,
} from "@yunoo/client-runtime/state/open-space";
import type { BotId, EnvironmentId, SpaceId } from "@yunoo/contracts";

import type { BotDirectory, DirectoryBlock, DirectoryBot } from "../../state/bot-directory.logic";

/** The ids of the spaces of `space`'s first machine once it goes one place up or down; null past the end. */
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

/** A bot, whose id is only unique on its machine. */
export interface SpaceBot {
  readonly environmentId: EnvironmentId;
  readonly id: BotId;
}

export const includesBot = (bots: ReadonlyArray<SpaceBot>, bot: SpaceBot) =>
  bots.some((entry) => entry.environmentId === bot.environmentId && entry.id === bot.id);

/** The bots in `bots` and not in `without`, by machine, in the order of `machines`. */
export const botsByMachine = (
  machines: ReadonlyArray<EnvironmentId>,
  bots: ReadonlyArray<SpaceBot>,
  without: ReadonlyArray<SpaceBot>,
): ReadonlyMap<EnvironmentId, ReadonlyArray<BotId>> =>
  new Map(
    machines.flatMap((environmentId) => {
      const ids = bots.flatMap((bot) =>
        bot.environmentId === environmentId && !includesBot(without, bot) ? [bot.id] : [],
      );
      return ids.length === 0 ? [] : [[environmentId, ids] as const];
    }),
  );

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

/** The machines to name under a space: none while there is one, or when it has the space's name. */
export function machinesToName(
  view: Pick<SpaceView, "servers">,
  space: Pick<ListedSpace, "name" | "parts">,
  labels: ReadonlyMap<EnvironmentId, string>,
): ReadonlyArray<string> {
  if (view.servers.size < 2) return [];
  const names = space.parts.flatMap((part) => labels.get(part) ?? []);
  return names.length === 1 && names[0] === space.name ? [] : names;
}

/** What tells a space from the others in a list of them all; null while there is only one. */
export function spaceLabel(
  view: SpaceView,
  of: SpaceRef | null,
  machineLabels: ReadonlyMap<EnvironmentId, string>,
): string | null {
  if (view.spaces.length < 2 || of === null) return null;
  const space = view.spaces.find((each) => sameSpace(spaceRefOf(each), of));
  if (space === undefined) return null;
  const isNamedTwice = view.spaces.some((other) => other !== space && other.name === space.name);
  const machines = isNamedTwice ? space.parts.flatMap((part) => machineLabels.get(part) ?? []) : [];
  return machines.length === 0 ? space.name : `${space.name} · ${machines.join(", ")}`;
}

/** A machine's bots, those of one space. */
export interface SpaceDirectory extends BotDirectory {
  readonly blocks: ReadonlyArray<DirectoryBlock & { readonly space: ListedSpace }>;
}

/** The bots of the open space, in the order it shows them; one block per space under "All", and per machine. */
export function directoryOfSpaces(view: SpaceView, directory: BotDirectory): SpaceDirectory {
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
    blocks: botListsOfSpaces(view, lists).map(({ block, layout, space }) => {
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
        space,
        ungrouped: entries(layout.ungrouped),
        groups: layout.groups.map(({ botIds, ...group }) => ({ ...group, bots: entries(botIds) })),
      };
    }),
  };
}
