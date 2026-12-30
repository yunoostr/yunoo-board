import type { BotGroupId, BotLayout, EnvironmentId } from "@yunoo/contracts";

import type { BotDirectory, DirectoryBot } from "../../state/bot-directory.logic";

/** One group of one machine, or its bots without a group. */
export interface TeamSection {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly group: { readonly id: BotGroupId; readonly name: string } | null;
  /** Set when several machines are shown, so the title says whose it is. */
  readonly machine: string | null;
  /** False for a team without groups: one plain list has nothing to be told apart from. */
  readonly titled: boolean;
  readonly bots: ReadonlyArray<DirectoryBot>;
}

/** The bots of one machine, or of one of its spaces. */
export interface TeamBlock {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly machine: string | null;
  readonly sections: ReadonlyArray<TeamSection>;
}

/**
 * For each block, its groups in the owner's order, the empty ones too since a bot can be put in
 * them, then its bots in none. A machine can have several blocks.
 */
export function teamBlocks(directory: BotDirectory): ReadonlyArray<TeamBlock> {
  const several = directory.blocks.length > 1;
  const blocksOf = new Map<EnvironmentId, number>();
  return directory.blocks.map((block) => {
    const { environmentId } = block;
    const place = blocksOf.get(environmentId) ?? 0;
    blocksOf.set(environmentId, place + 1);
    const key = `${environmentId}:${place}`;
    const machine = several ? block.label : null;
    return {
      key,
      environmentId,
      machine,
      sections: [
        ...block.groups.map((group) => ({
          key: `${key}:${group.id}`,
          environmentId,
          machine,
          group: { id: group.id, name: group.name },
          titled: true,
          bots: group.bots,
        })),
        ...(block.ungrouped.length === 0
          ? []
          : [
              {
                key: `${key}:none`,
                environmentId,
                machine,
                group: null,
                titled: several || block.groups.length > 0,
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
