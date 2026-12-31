import type { ListedSpace } from "@yunoo/client-runtime/state/open-space";
import type { BotGroupId, BotLayout, EnvironmentId, SpaceId } from "@yunoo/contracts";

import type { DirectoryBot } from "../../state/bot-directory.logic";
import type { SpaceDirectory } from "../spaces/spaces.logic";

/** One group of a space on one machine, or its bots without a group. */
export interface TeamSection {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly spaceId: SpaceId;
  readonly group: { readonly id: BotGroupId; readonly name: string } | null;
  /** Its space when several are shown, and its machine when the space is on several. */
  readonly place: string | null;
  /** False for a team without groups: one plain list has nothing to be told apart from. */
  readonly titled: boolean;
  readonly bots: ReadonlyArray<DirectoryBot>;
}

/** The bots a space has on one machine. */
export interface TeamBlock {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly spaceId: SpaceId;
  readonly place: string | null;
  readonly sections: ReadonlyArray<TeamSection>;
}

/**
 * For each block, its groups in the owner's order, the empty ones too since a bot can be put in
 * them, then its bots in none. `nameOf` gives the name to show of a space, or null when it is
 * already known.
 */
export function teamBlocks(
  directory: SpaceDirectory,
  nameOf: (space: ListedSpace) => string | null,
): ReadonlyArray<TeamBlock> {
  return directory.blocks.map((block) => {
    const { space } = block;
    const key = `${block.environmentId}:${space.id}`;
    const name = nameOf(space);
    const place =
      space.parts.length < 2
        ? name
        : name === null
          ? block.label
          : `${space.name} · ${block.label}`;
    const of = { environmentId: block.environmentId, spaceId: space.id, place };
    return {
      ...of,
      key,
      sections: [
        ...block.groups.map((group) => ({
          ...of,
          key: `${key}:${group.id}`,
          group: { id: group.id, name: group.name },
          titled: true,
          bots: group.bots,
        })),
        ...(block.ungrouped.length === 0
          ? []
          : [
              {
                ...of,
                key: `${key}:none`,
                group: null,
                titled: place !== null || block.groups.length > 0,
                bots: block.ungrouped,
              },
            ]),
      ],
    };
  });
}

/** The group one place up or down; null at either end, and once it is gone. */
export function stepBotGroup(layout: BotLayout, id: BotGroupId, step: -1 | 1): BotLayout | null {
  const from = layout.groups.findIndex((group) => group.id === id);
  const group = layout.groups[from];
  const other = layout.groups[from + step];
  if (group === undefined || other === undefined) return null;
  return {
    ...layout,
    groups: layout.groups.map((entry, index) =>
      index === from ? other : index === from + step ? group : entry,
    ),
  };
}
