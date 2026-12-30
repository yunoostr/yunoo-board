import type { BotGroupId, BotId, BotLayout } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { stepBotInLayout } from "./botBar.logic";

const id = (name: string) => name as BotId;
const DEV = "dev" as BotGroupId;
const SHOP = "shop" as BotGroupId;
const layout: BotLayout = {
  ungrouped: [id("a"), id("b")],
  groups: [
    { id: DEV, name: "Dev", botIds: [id("c")] },
    { id: SHOP, name: "Shop", botIds: [id("d")] },
  ],
};
const open = () => false;
const shape = (next: BotLayout | null) =>
  next && [next.ungrouped.join(""), ...next.groups.map((group) => group.botIds.join(""))];

describe("stepBotInLayout", () => {
  it("swaps a bot with its neighbor", () => {
    expect(shape(stepBotInLayout(layout, id("a"), 1, open))).toEqual(["ba", "c", "d"]);
    expect(shape(stepBotInLayout(layout, id("b"), -1, open))).toEqual(["ba", "c", "d"]);
  });

  it("enters the next list past the end of its own", () => {
    expect(shape(stepBotInLayout(layout, id("b"), 1, open))).toEqual(["a", "bc", "d"]);
    expect(shape(stepBotInLayout(layout, id("c"), -1, open))).toEqual(["abc", "", "d"]);
  });

  it("jumps over a folded group, where the row would vanish", () => {
    const folded = (group: BotGroupId) => group === DEV;
    expect(shape(stepBotInLayout(layout, id("b"), 1, folded))).toEqual(["a", "c", "bd"]);
    expect(shape(stepBotInLayout(layout, id("d"), -1, folded))).toEqual(["abd", "c", ""]);
  });

  it("stops at both ends of the bar", () => {
    expect(stepBotInLayout(layout, id("a"), -1, open)).toBeNull();
    expect(stepBotInLayout(layout, id("d"), 1, open)).toBeNull();
    expect(stepBotInLayout(layout, id("gone"), 1, open)).toBeNull();
  });
});
