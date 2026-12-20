import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";

import { missingInboxItemView, parseInboxItemParams } from "./inbox-item-route";

describe("parseInboxItemParams", () => {
  it("reads the ids of a link", () => {
    const parsed = parseInboxItemParams({ environmentId: "env-1", itemId: "question:1" });
    expect(Option.isSome(parsed)).toBe(true);
  });
  it.each([
    [" ", "item"],
    ["env", " "],
    ["", "item"],
    ["env", ""],
  ])("refuses %j / %j instead of throwing", (environmentId, itemId) => {
    expect(Option.isNone(parseInboxItemParams({ environmentId, itemId }))).toBe(true);
  });
});

describe("missingInboxItemView", () => {
  it("waits while a machine has not answered", () => {
    expect(missingInboxItemView({ loaded: false, offline: false })).toBe("loading");
  });
  it("says the item is gone once every list arrived", () => {
    expect(missingInboxItemView({ loaded: true, offline: false })).toBe("gone");
  });
  it("blames the machine, not the item, when it is away", () => {
    expect(missingInboxItemView({ loaded: true, offline: true })).toBe("offline");
    expect(missingInboxItemView({ loaded: false, offline: true })).toBe("offline");
  });
});
