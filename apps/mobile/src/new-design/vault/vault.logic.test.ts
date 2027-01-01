import { type Bot, BotId, type BotSecretAccess } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { accessAfter, changesOf, NEW_KEY, NO_EDITS, withoutAccess } from "./vault.logic";

const at = "2027-01-01T08:00:00.000Z";
const later = "2027-01-02T08:00:00.000Z";
const id = (name: string) => BotId.make(name);
const bot = (name: string, more: Partial<Bot> = {}) => ({ id: id(name), createdAt: at, ...more });
const team = [bot("felix"), bot("nour"), bot("zoe")];
const some = (...names: string[]): BotSecretAccess => ({
  type: "some",
  bots: names.map((name) => ({ id: id(name), since: at })),
});
const key = (access: BotSecretAccess) => ({ name: "SHOP_KEY", description: "Orders", access });
const switched = (...bots: Array<[string, boolean]>) => ({
  ...NO_EDITS,
  bots: new Map(bots.map(([name, has]) => [id(name), has])),
});

it("gives a new key to nobody until a bot is switched on", () => {
  expect(accessAfter(NEW_KEY, NO_EDITS, team)).toEqual({ type: "none" });
  expect(accessAfter(NEW_KEY, switched(["nour", true]), team)).toEqual(some("nour"));
  expect(accessAfter(NEW_KEY, { ...NO_EDITS, all: true }, team)).toEqual({ type: "all" });
});

it("keeps the bots it cannot see, and lets them be switched off", () => {
  const broken = key(some("gone", "felix"));
  expect(accessAfter(broken, switched(["nour", true]), team)).toEqual(
    some("gone", "felix", "nour"),
  );
  expect(accessAfter(broken, switched(["gone", false]), team)).toEqual(some("felix"));
});

it("sends only what differs, whatever the order of the bots", () => {
  const before = key(some("nour", "felix"));
  expect(changesOf(before, NO_EDITS, team)).toEqual({});
  // Off and on again, and the same words typed again.
  const back = { ...switched(["nour", true]), name: "SHOP_KEY", purpose: " Orders " };
  expect(changesOf(before, back, team)).toEqual({});
  expect(changesOf(before, { ...NO_EDITS, purpose: "" }, team)).toEqual({ description: "" });
  expect(changesOf(before, switched(["nour", false], ["felix", false]), team)).toEqual({
    access: { type: "none" },
  });
});

it("keeps what was switched over a key that changed since", () => {
  const edits = switched(["zoe", true]);
  expect(accessAfter(key(some("nour")), edits, team)).toEqual(some("nour", "zoe"));
  expect(accessAfter(key(some("felix")), edits, team)).toEqual(some("felix", "zoe"));
});

it("knows a bot whose settings cannot be read by its id", () => {
  const unread = [bot("felix", { createdAt: later, settingsNotice: "damaged" })];
  expect(accessAfter(key(some("felix")), switched(["felix", true]), unread)).toEqual(some("felix"));
});

it("tells a lost access from a lost name", () => {
  const removing = [id("felix"), id("nour")];
  expect(withoutAccess(some("felix"), removing)).toEqual(["nour"]);
  expect(withoutAccess({ type: "all" }, removing)).toEqual([]);
  expect(withoutAccess({ type: "none" }, removing)).toEqual(removing);
});
