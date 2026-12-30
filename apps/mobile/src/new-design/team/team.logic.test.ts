import { BotGroupId, BotId, type BotLayout, EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { BotDirectory, DirectoryBlock } from "../../state/bot-directory.logic";
import { stepBotGroup, teamBlocks } from "./team.logic";

const design = BotGroupId.make("design");
const launch = BotGroupId.make("launch");
const block = (id: string, changes: Partial<DirectoryBlock> = {}): DirectoryBlock => ({
  environmentId: EnvironmentId.make(id),
  label: id,
  offline: false,
  ungrouped: [],
  groups: [],
  ...changes,
});
const directory = (...blocks: ReadonlyArray<DirectoryBlock>): BotDirectory => ({
  blocks,
  showEnvironment: blocks.length > 1,
  loading: false,
  silent: [],
});
// The sections only carry the bots along.
const bots = [{}] as unknown as DirectoryBlock["ungrouped"];

const teamSections = (shown: BotDirectory) => teamBlocks(shown).flatMap(({ sections }) => sections);

describe("teamBlocks", () => {
  it("lists the groups, an empty one too, before the bots in none", () => {
    const sections = teamSections(
      directory(
        block("atelier", { ungrouped: bots, groups: [{ id: design, name: "Design", bots: [] }] }),
      ),
    );
    expect(sections.map(({ group, titled }) => [group?.name, titled])).toEqual([
      ["Design", true],
      [undefined, true],
    ]);
  });

  it("gives a team without groups one list without a title", () => {
    expect(teamSections(directory(block("atelier", { ungrouped: bots })))).toMatchObject([
      { group: null, titled: false, machine: null },
    ]);
  });

  it("says whose bots they are once several machines are shown, and skips one without bots", () => {
    const sections = teamSections(
      directory(
        block("atelier", { ungrouped: bots }),
        block("studio"),
        block("vps", { ungrouped: bots }),
      ),
    );
    expect(sections.map(({ machine, titled }) => [machine, titled])).toEqual([
      ["atelier", true],
      ["vps", true],
    ]);
  });

  it("keeps two blocks of one machine apart", () => {
    const groups = (id: BotGroupId) => ({ groups: [{ id, name: "Design", bots: [] }] });
    const blocks = teamBlocks(
      directory(block("atelier", groups(design)), block("atelier", groups(launch))),
    );
    expect(new Set(blocks.map(({ key }) => key)).size).toBe(2);
    expect(blocks.map(({ sections }) => sections.map(({ group }) => group?.id))).toEqual([
      [design],
      [launch],
    ]);
  });
});

describe("stepBotGroup", () => {
  const layout: BotLayout = {
    ungrouped: [BotId.make("nour")],
    groups: [
      { id: design, name: "Design", botIds: [BotId.make("felix")] },
      { id: launch, name: "Launch", botIds: [] },
    ],
  };

  it("swaps a group with its neighbour and leaves the bots where they are", () => {
    const next = stepBotGroup(layout, launch, -1);
    expect(next).toEqual({ ...layout, groups: [layout.groups[1], layout.groups[0]] });
  });

  it("changes nothing at either end, nor for a group that is gone", () => {
    expect(stepBotGroup(layout, design, -1)).toBeNull();
    expect(stepBotGroup(layout, launch, 1)).toBeNull();
    expect(stepBotGroup(layout, BotGroupId.make("gone"), 1)).toBeNull();
  });
});
