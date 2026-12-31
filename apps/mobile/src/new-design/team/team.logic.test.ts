import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import type { ListedSpace } from "@yunoo/client-runtime/state/open-space";
import { BotGroupId, BotId, type BotLayout, EnvironmentId, SpaceId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { SpaceDirectory } from "../spaces/spaces.logic";
import { stepBotGroup, teamBlocks } from "./team.logic";

type Block = SpaceDirectory["blocks"][number];

const design = BotGroupId.make("design");
const launch = BotGroupId.make("launch");
const space = (name: string, ...machines: ReadonlyArray<string>): ListedSpace => {
  const parts = machines.map((id) => EnvironmentId.make(id));
  return {
    ...shownSpaces(null, name).spaces[0]!,
    id: SpaceId.make(name),
    environmentId: parts[0]!,
    parts,
  };
};
const home = space("Home", "atelier");
const block = (machine: string, of: ListedSpace, changes: Partial<Block> = {}): Block => ({
  environmentId: EnvironmentId.make(machine),
  label: machine,
  offline: false,
  space: of,
  ungrouped: [],
  groups: [],
  ...changes,
});
const directory = (...blocks: ReadonlyArray<Block>): SpaceDirectory => ({
  blocks,
  showEnvironment: false,
  loading: false,
  silent: [],
});
// The sections only carry the bots along.
const bots = [{}] as unknown as Block["ungrouped"];
const named = (of: ListedSpace) => of.name;
const unnamed = () => null;

describe("teamBlocks", () => {
  it("lists the groups, an empty one too, before the bots in none", () => {
    const [shown] = teamBlocks(
      directory(
        block("atelier", home, {
          ungrouped: bots,
          groups: [{ id: design, name: "Design", bots: [] }],
        }),
      ),
      unnamed,
    );
    expect(shown?.sections.map(({ group, titled }) => [group?.name, titled])).toEqual([
      ["Design", true],
      [undefined, true],
    ]);
  });

  it("gives a team without groups one list without a title", () => {
    const [shown] = teamBlocks(directory(block("atelier", home, { ungrouped: bots })), unnamed);
    expect(shown?.sections).toMatchObject([{ group: null, titled: false, place: null }]);
  });

  it("names the space of each block under All, one without bots too", () => {
    const blocks = teamBlocks(
      directory(
        block("atelier", home, { ungrouped: bots }),
        block("atelier", space("Books", "atelier")),
      ),
      named,
    );
    expect(blocks.map(({ place, sections }) => [place, sections.length])).toEqual([
      ["Home", 1],
      ["Books", 0],
    ]);
    expect(blocks[0]?.sections[0]).toMatchObject({ place: "Home", titled: true });
  });

  it("names the machine too when a space is on several", () => {
    const shared = space("Books", "atelier", "vps");
    const both = directory(block("atelier", shared), block("vps", shared));
    const places = (nameOf: (of: ListedSpace) => string | null) =>
      teamBlocks(both, nameOf).map(({ place }) => place);
    expect(places(unnamed)).toEqual(["atelier", "vps"]);
    expect(places(named)).toEqual(["Books · atelier", "Books · vps"]);
  });

  it("keeps two spaces of one machine apart, each group with its own", () => {
    const groups = (id: BotGroupId) => ({ groups: [{ id, name: "Design", bots: [] }] });
    const books = space("Books", "atelier");
    const blocks = teamBlocks(
      directory(block("atelier", home, groups(design)), block("atelier", books, groups(launch))),
      named,
    );
    expect(new Set(blocks.map(({ key }) => key)).size).toBe(2);
    expect(
      blocks.flatMap(({ sections }) => sections.map(({ group, spaceId }) => [group?.id, spaceId])),
    ).toEqual([
      [design, home.id],
      [launch, books.id],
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
