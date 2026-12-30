import { spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import {
  type Bot,
  BotGroupId,
  type BotId,
  type BotLayout,
  EnvironmentId,
  SpaceId,
} from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import {
  isInTab,
  sortTeamBots,
  stepBotGroup,
  type TeamBot,
  teamLayouts,
  teamSections,
} from "./team.logic";

const entry = (id: string, patch: Partial<TeamBot> = {}): TeamBot => ({
  bot: { id: id as BotId, name: id } as Bot,
  threads: [],
  threadCount: 0,
  working: false,
  decisions: 0,
  message: null,
  lastAt: null,
  ...patch,
});
const ids = (bots: ReadonlyArray<TeamBot>) => bots.map(({ bot }) => bot.id);
const SHOP = BotGroupId.make("shop");
const SITE = BotGroupId.make("site");
const layout: BotLayout = {
  ungrouped: ["zoe" as BotId, "paul" as BotId],
  groups: [
    { id: SHOP, name: "Shop", botIds: ["felix" as BotId, "gone" as BotId] },
    { id: SITE, name: "Site", botIds: [] },
  ],
};

it("lists the groups in the owner's order, then the bots in none", () => {
  const bots = new Map(["felix", "paul", "zoe"].map((id) => [id, entry(id)]));
  expect(
    teamSections(layout, bots).map(({ group, bots: shown }) => [group?.name ?? null, ids(shown)]),
  ).toEqual([
    ["Shop", ["felix"]],
    ["Site", []],
    [null, ["zoe", "paul"]],
  ]);
});

it("keeps the owner's order unless another one is asked", () => {
  const bots = [
    entry("zoe"),
    entry("felix", { lastAt: "2026-12-30T10:00:00.000Z" }),
    entry("paul", { lastAt: "2026-12-30T12:00:00.000Z" }),
  ];
  expect(ids(sortTeamBots(bots, "order", "en"))).toEqual(["zoe", "felix", "paul"]);
  expect(ids(sortTeamBots(bots, "name", "en"))).toEqual(["felix", "paul", "zoe"]);
  expect(ids(sortTeamBots(bots, "activity", "en"))).toEqual(["paul", "felix", "zoe"]);
});

it("counts a bot that works and waits for the person in both tabs", () => {
  const both = entry("felix", { working: true, decisions: 1 });
  expect([isInTab(both, "working"), isInTab(both, "waiting")]).toEqual([true, true]);
  expect(isInTab(entry("zoe"), "waiting")).toBe(false);
});

it("moves a group one place, and nowhere past the ends", () => {
  expect(stepBotGroup(layout, SITE, -1).groups.map((group) => group.id)).toEqual([SITE, SHOP]);
  expect(stepBotGroup(layout, SITE, 1)).toBe(layout);
  expect(stepBotGroup(layout, SHOP, -1)).toBe(layout);
});

it("lists the open space, each of them under All, and saves the order of the whole machine", () => {
  const environmentId = EnvironmentId.make("home");
  const space = (id: string, name: string | null) => ({
    id: SpaceId.make(id),
    name,
    color: "#c8643c",
    icon: null,
    isDefault: name === null,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  });
  const servers = (spaces: ReadonlyArray<ReturnType<typeof space>>) =>
    new Map([
      [
        environmentId,
        shownSpaces(
          { spaces, bots: [{ botId: "zoe" as BotId, spaceId: SpaceId.make("books") }] },
          "Pottery",
        ),
      ],
    ]);
  const machine = {
    environmentId,
    layout: { ungrouped: ["zoe", "paul", "felix"] as Array<BotId>, groups: [] },
    loaded: true,
    status: "ready" as const,
  };
  const listed = (open: string | null) =>
    teamLayouts(
      spaceView(
        servers([space("first", null), space("books", "Books")]),
        open === null ? null : { environmentId, spaceId: SpaceId.make(open) },
      ),
      [machine],
    );
  const shown = (open: string | null) =>
    listed(open).map((team) => [team.space?.name, team.layout.ungrouped]);
  expect(shown(null)).toEqual([
    ["Pottery", ["paul", "felix"]],
    ["Books", ["zoe"]],
  ]);
  expect(shown("books")).toEqual([["Books", ["zoe"]]]);
  const [home] = listed("first");
  const turned = home!.whole({ ungrouped: ["felix", "paul"] as Array<BotId>, groups: [] });
  expect(turned.ungrouped.toSorted()).toEqual(["felix", "paul", "zoe"]);
  expect(turned.ungrouped.filter((id) => id !== "zoe")).toEqual(["felix", "paul"]);

  // Two machines hold the same space: one list for each, with its name.
  const other = EnvironmentId.make("other");
  const held = servers([space("first", null), space("books", "Books")]).get(environmentId)!;
  const both = new Map([environmentId, other].map((id) => [id, held] as const));
  const parts = teamLayouts(spaceView(both, null), [
    machine,
    { ...machine, environmentId: other },
  ]).filter((team) => team.space?.name === "Books");
  expect(parts.map((team) => [team.environmentId, team.isPart])).toEqual([
    [environmentId, true],
    [other, true],
  ]);
  expect(new Set(parts.map(({ key }) => key)).size).toBe(2);

  const [alone] = teamLayouts(spaceView(servers([space("first", null)]), null), [machine]);
  expect([alone?.space, alone?.layout]).toEqual([null, machine.layout]);
});
