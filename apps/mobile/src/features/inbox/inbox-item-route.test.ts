import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";

import {
  inboxItemKey,
  missingInboxItemView,
  openInboxItemKey,
  parseInboxItemParams,
} from "./inbox-item-route";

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

describe("openInboxItemKey", () => {
  const item = { name: "InboxItem", params: { environmentId: "env", itemId: "i" } };
  const at = (...routes: Array<{ name: string; params?: object }>) => ({
    index: routes.length - 1,
    routes,
  });

  it("names the item the detail column shows", () => {
    expect(openInboxItemKey(at({ name: "Home" }, item))).toBe(inboxItemKey("env", "i"));
  });

  it("names none when a chat sits on the item, or another page is open", () => {
    expect(openInboxItemKey(at({ name: "Home" }, item, { name: "Thread" }))).toBeNull();
    expect(openInboxItemKey(at({ name: "Home" }, { name: "Thread" }))).toBeNull();
    expect(openInboxItemKey(at({ name: "Home" }))).toBeNull();
  });

  it("keeps the item selected under a sheet", () => {
    expect(openInboxItemKey(at({ name: "Home" }, item, { name: "Connections" }))).toBe(
      inboxItemKey("env", "i"),
    );
  });
});
