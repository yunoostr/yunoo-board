import { type Bot, BotGroupId, type BotId, type BotLayout } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { isInTab, sortTeamBots, stepBotGroup, type TeamBot, teamSections } from "./team.logic";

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
