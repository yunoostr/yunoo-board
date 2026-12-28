import { describe, expect, it } from "vite-plus/test";

import { m } from "../../i18n/messages";
import { threadGroupChoice, threadGroupMenuActions } from "./thread-group-menu";

const site = { id: "site", name: "Site" };
const pay = { id: "pay", name: "Payment" };
const menu = (group: typeof site | null, groups = [pay, site], inlineSections = false) =>
  threadGroupMenuActions({ thread: { group }, groups, inlineSections }, m);

describe("threadGroupMenuActions", () => {
  it("offers every group and a new one to a thread in none", () => {
    const [entry, ...rest] = menu(null);
    expect(rest).toEqual([]);
    expect(entry!.subactions!.map(({ id }) => id)).toEqual([
      "group-join:pay",
      "group-join:site",
      "group-new",
    ]);
  });

  it("offers the other groups and the way out to a grouped thread", () => {
    const [entry, leave] = menu(site);
    expect(entry!.subactions!.map(({ id }) => id)).toEqual(["group-join:pay", "group-new"]);
    expect(leave!.id).toBe("group-leave");
  });

  it("asks for a new group at once when there is no other to join", () => {
    expect(menu(null, []).map(({ id, subactions }) => [id, subactions])).toEqual([
      ["group-new", undefined],
    ]);
    expect(menu(site, [site]).map(({ id }) => id)).toEqual(["group-new", "group-leave"]);
  });

  it("puts the new group in a section of its own on iOS", () => {
    const last = menu(null, [pay], true)[0]!.subactions!.at(-1)!;
    expect(last.displayInline).toBe(true);
    expect(last.subactions!.map(({ id }) => id)).toEqual(["group-new"]);
  });
});

describe("threadGroupChoice", () => {
  it("reads its own picks and leaves the others to the rest of the menu", () => {
    expect(
      ["group-join:pay", "group-new", "group-leave", "copy-thread"].map(threadGroupChoice),
    ).toEqual([{ type: "join", groupId: "pay" }, { type: "new" }, { type: "leave" }, null]);
  });
});
