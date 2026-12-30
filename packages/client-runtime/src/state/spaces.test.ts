import { type BotLayout, BotGroupId, BotId, type Space, SpaceId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  botLayoutOfSpace,
  shownSpaces,
  spaceOfBot,
  spaceOfInboxItem,
  spaceOfThread,
  spacesOfAutomation,
  withBotLayoutOfSpace,
} from "./spaces.ts";

const home = SpaceId.make("home");
const shop = SpaceId.make("shop");
const kiln = SpaceId.make("kiln");
const [hugo, lea, marc, zoe] = ["hugo", "lea", "marc", "zoe"].map((id) => BotId.make(id)) as [
  BotId,
  BotId,
  BotId,
  BotId,
];

const space = (id: SpaceId, name: string | null): Space => ({
  id,
  name,
  color: "#3fb8a1",
  icon: null,
  isDefault: name === null,
  createdAt: "2026-12-29T00:00:00.000Z",
  updatedAt: "2026-12-29T00:00:00.000Z",
});
const spaces = shownSpaces(
  {
    spaces: [space(shop, "Boutique"), space(home, null), space(kiln, "Four")],
    bots: [
      { botId: lea, spaceId: shop },
      { botId: marc, spaceId: kiln },
      { botId: zoe, spaceId: SpaceId.make("deleted") },
    ],
  },
  "Poterie",
);

describe("shownSpaces", () => {
  it("shows a server without spaces as one, under its own name", () => {
    const one = shownSpaces(null, "Poterie");
    expect(one.spaces.map(({ name, isDefault }) => [name, isDefault])).toEqual([["Poterie", true]]);
    expect(spaceOfBot(one, hugo)).toBe(one.defaultId);
  });

  it("keeps the owner's order, and the server's name for the space without one", () => {
    expect(spaces.spaces.map(({ name }) => name)).toEqual(["Boutique", "Poterie", "Four"]);
    expect(spaces.defaultId).toBe(home);
  });
});

describe("the space of", () => {
  it("a thread is its bot's, else its own, else its opener's, else the default one", () => {
    expect(spaceOfThread(spaces, { botId: lea, spaceId: kiln })).toBe(shop);
    expect(spaceOfThread(spaces, { botId: hugo, spaceId: kiln })).toBe(home);
    expect(spaceOfThread(spaces, { spaceId: kiln, originBot: { botId: lea } })).toBe(kiln);
    expect(spaceOfThread(spaces, { originBot: { botId: lea } })).toBe(shop);
    expect(spaceOfThread(spaces, {})).toBe(home);
  });

  it("what names a deleted space is the default one", () => {
    expect(spaceOfBot(spaces, zoe)).toBe(home);
    expect(spaceOfThread(spaces, { spaceId: SpaceId.make("deleted") })).toBe(home);
    expect(spacesOfAutomation(spaces, { spaceId: SpaceId.make("deleted") })).toEqual([home]);
  });

  it("a linked server's bot is not the one of the same id here", () => {
    const originBot = { botId: lea, linkSessionId: "link" };
    expect(spaceOfThread(spaces, { originBot })).toBe(home);
  });

  it("an inbox item is its thread's", () => {
    expect(spaceOfInboxItem(spaces, { botId: lea })).toBe(shop);
    expect(spaceOfInboxItem(spaces, { botId: null, originBotId: marc })).toBe(kiln);
    expect(spaceOfInboxItem(spaces, { botId: null, spaceId: shop })).toBe(shop);
    expect(spaceOfInboxItem(spaces, { botId: null })).toBe(home);
  });

  it("an automation is every one of its bots', else the one it was made in", () => {
    expect(spacesOfAutomation(spaces, { bots: [lea, marc, lea], spaceId: home })).toEqual([
      shop,
      kiln,
    ]);
    expect(spacesOfAutomation(spaces, { bots: [], spaceId: shop })).toEqual([shop]);
    expect(spacesOfAutomation(spaces, {})).toEqual([home]);
  });
});

describe("the order of the bots in one space", () => {
  const bots = [hugo, lea, marc, zoe].map((id) => ({ id }));
  const group = (id: string, botIds: ReadonlyArray<BotId>, spaceId?: SpaceId) => ({
    id: BotGroupId.make(id),
    name: id,
    botIds: [...botIds],
    ...(spaceId === undefined ? {} : { spaceId }),
  });
  const layout: BotLayout = {
    ungrouped: [zoe],
    groups: [group("sales", [lea, hugo], shop), group("fire", [marc], kiln), group("old", [])],
  };

  it("shows its groups and its bots, a moved one outside any group", () => {
    expect(botLayoutOfSpace(bots, layout, spaces, shop)).toEqual({
      ungrouped: [],
      groups: [group("sales", [lea], shop)],
    });
    expect(botLayoutOfSpace(bots, layout, spaces, home)).toEqual({
      ungrouped: [zoe, hugo],
      groups: [group("old", [], home)],
    });
  });

  it("is saved without touching the other spaces' part", () => {
    const next = withBotLayoutOfSpace(layout, spaces, shop, {
      ungrouped: [lea],
      groups: [group("new", []), group("sales", [])],
    });
    expect(next.ungrouped).toEqual([zoe, lea]);
    expect(next.groups.map(({ id, spaceId, botIds }) => [id, spaceId, botIds])).toEqual([
      ["new", shop, []],
      ["sales", shop, [hugo]],
      ["fire", kiln, [marc]],
      ["old", undefined, []],
    ]);
  });

  const inSales = (saved: BotLayout) => saved.groups.find(({ id }) => id === "sales")?.botIds;

  it("keeps the place of a bot that was moved away, arranged here or there", () => {
    // Hugo was moved from the shop to the default space; everyone is back in the shop at the end.
    const sales = { ungrouped: [], groups: [group("sales", [lea, hugo], shop)] };
    const list = (bots: ReadonlyArray<BotId>) =>
      shownSpaces(
        {
          spaces: [space(home, null), space(shop, "Shop")],
          bots: bots.map((botId) => ({ botId, spaceId: shop })),
        },
        "VPS",
      );
    const away = list([lea, zoe]);
    const back = list([lea, zoe, hugo]);

    const here = withBotLayoutOfSpace(sales, away, shop, {
      ungrouped: [],
      groups: [group("sales", [zoe, lea])],
    });
    expect(inSales(here)).toEqual([zoe, lea, hugo]);
    expect(botLayoutOfSpace(bots, here, back, shop).groups[0]?.botIds).toEqual([zoe, lea, hugo]);

    const there = withBotLayoutOfSpace(sales, away, home, { ungrouped: [marc, hugo], groups: [] });
    expect(there.ungrouped).toEqual([marc]);
    expect(inSales(there)).toEqual([lea, hugo]);

    // Put elsewhere by hand where it is now, it belongs there.
    const chosen = withBotLayoutOfSpace(sales, away, home, { ungrouped: [hugo, marc], groups: [] });
    expect(chosen.ungrouped).toEqual([hugo, marc]);
    expect(inSales(chosen)).toEqual([lea]);
  });

  it("keeps the place of a moved bot when another moved one is put in a group", () => {
    const paul = BotId.make("paul");
    const saved = { ungrouped: [zoe], groups: [group("sales", [lea, hugo, paul], shop)] };
    const away = shownSpaces(
      {
        spaces: [space(home, null), space(shop, "Shop")],
        bots: [{ botId: lea, spaceId: shop }],
      },
      "VPS",
    );
    const all = [lea, zoe, hugo, paul].map((id) => ({ id }));
    expect(botLayoutOfSpace(all, saved, away, home).ungrouped).toEqual([zoe, hugo, paul]);

    const one = withBotLayoutOfSpace(saved, away, home, {
      ungrouped: [zoe, paul],
      groups: [group("new", [hugo])],
    });
    expect(one.ungrouped).toEqual([zoe]);
    expect(inSales(one)).toEqual([lea, paul]);

    const both = withBotLayoutOfSpace(saved, away, home, {
      ungrouped: [paul, zoe],
      groups: [group("new", [hugo])],
    });
    expect(both.ungrouped).toEqual([paul, zoe]);
    expect(inSales(both)).toEqual([lea]);
  });

  it("keeps the order of the other spaces' bots, however this one is arranged", () => {
    // Zoé and Hugo are in the default space, Léa and Marc in the shop.
    const both = shownSpaces(
      {
        spaces: [space(home, null), space(shop, "Shop")],
        bots: [lea, marc].map((botId) => ({ botId, spaceId: shop })),
      },
      "VPS",
    );
    const saved = { ungrouped: [zoe, lea, hugo, marc], groups: [] };
    const next = withBotLayoutOfSpace(saved, both, home, { ungrouped: [hugo, zoe], groups: [] });
    expect(botLayoutOfSpace(bots, next, both, home).ungrouped).toEqual([hugo, zoe]);
    expect(botLayoutOfSpace(bots, next, both, shop).ungrouped).toEqual([lea, marc]);
  });

  it("puts a bot that was moved away outside any group once its group is deleted", () => {
    const next = withBotLayoutOfSpace(layout, spaces, shop, { ungrouped: [lea], groups: [] });
    expect(next.ungrouped).toEqual([zoe, lea, hugo]);
  });
});
