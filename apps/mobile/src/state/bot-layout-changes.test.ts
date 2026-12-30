import { addBotGroup } from "@yunoo/client-runtime/state/bots";
import type { ShownBots } from "@yunoo/client-runtime/state/shown-bots";
import { BotGroupId, type BotLayout, EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "./atom-registry";
import { changeBotLayout } from "./bot-layout-changes";

const lists = new Map<string, Atom.Writable<ShownBots>>();
vi.mock("./bots", () => ({
  shownBotsAtom: (environmentId: string) => lists.get(environmentId),
}));

const layoutOf = (...names: ReadonlyArray<string>): BotLayout => ({
  ungrouped: [],
  groups: names.map((name) => ({ id: BotGroupId.make(name), name, botIds: [] })),
});
const adding = (name: string) => (layout: BotLayout) =>
  addBotGroup(layout, BotGroupId.make(name), name);
const namesOf = (layout: BotLayout) => layout.groups.map((group) => group.name);

let machine = EnvironmentId.make("atelier");
let machines = 0;
let sent: Array<{
  readonly layout: BotLayout;
  readonly answer: (stored: BotLayout | null) => void;
}> = [];
const send = (layout: BotLayout) =>
  new Promise<BotLayout | null>((answer) => sent.push({ layout, answer }));

/** The machine's list says this, over a live connection or not. */
const list = (layout: BotLayout, live = true) => {
  const shown: ShownBots = { bots: [], layout, kept: !live, live, failed: false };
  const atom = lists.get(machine) ?? Atom.make(shown);
  lists.set(machine, atom);
  appAtomRegistry.set(atom, shown);
};
const change = (name: string) => changeBotLayout(machine, adding(name), send);
const sentNames = () => sent.map(({ layout }) => namesOf(layout));

beforeEach(() => {
  machines += 1;
  machine = EnvironmentId.make(`atelier-${machines}`);
  sent = [];
  list(layoutOf("Design"));
});

describe("changeBotLayout", () => {
  it("keeps both of two changes, the second asked before the first is answered", async () => {
    const first = change("Books");
    const second = change("Launch");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    sent[0]!.answer(sent[0]!.layout);
    await first;
    // The list has yet to say it: the second one starts from what the server stored.
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sentNames()).toEqual([
      ["Design", "Books"],
      ["Design", "Books", "Launch"],
    ]);
    sent[1]!.answer(sent[1]!.layout);
    expect(await second).toBe(true);

    // The list catches up one change at a time: a third one still loses nothing.
    list(layoutOf("Design", "Books"));
    const third = change("Press");
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sentNames()[2]).toEqual(["Design", "Books", "Launch", "Press"]);
    sent[2]!.answer(null);
    await third;
  });

  it("starts from the list again once it says something newer", async () => {
    const first = change("Books");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    sent[0]!.answer(sent[0]!.layout);
    await first;
    // Changed from the computer since.
    list(layoutOf("Books"));
    void change("Launch");
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sentNames()[1]).toEqual(["Books", "Launch"]);
  });

  it("starts from the list when it said the change before the answer came", async () => {
    const first = change("Books");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    list(sent[0]!.layout);
    list(layoutOf("Books"));
    sent[0]!.answer(sent[0]!.layout);
    await first;
    void change("Launch");
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sentNames()[1]).toEqual(["Books", "Launch"]);
  });

  it("goes on after a change that did not go through, without it", async () => {
    const first = change("Books");
    const second = change("Launch");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    sent[0]!.answer(null);
    await first;
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sentNames()[1]).toEqual(["Design", "Launch"]);
    sent[1]!.answer(null);
    await second;
  });

  it("sends nothing while the order is not the server's own, nor for no change", async () => {
    list(layoutOf("Design"), false);
    expect(await change("Books")).toBe(false);
    list(layoutOf("Design"));
    expect(await changeBotLayout(machine, () => null, send)).toBe(true);
    expect(sent).toEqual([]);
  });
});
