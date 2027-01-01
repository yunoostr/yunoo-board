import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import { BotId, type ContextMenuItem, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { DraftId } from "../../composerDraftStore";
import type { ThreadActionMenuId } from "../threadActionMenu.logic";
import { buildThreadActionMenuItems } from "../threadActionMenu.logic";
import {
  arrangeThreadTabMenu,
  botHolding,
  botTabs,
  conversationOfBot,
  fitTabs,
  otherThreads,
  threadBlocks,
  withUnsentChats,
} from "./threadTabs.logic";

const environmentId = EnvironmentId.make("workshop");
const felix = { id: BotId.make("felix"), mainThreadId: ThreadId.make("main") };
const nour = { id: BotId.make("nour") };
const now = "2026-12-30T12:00:00.000Z";

const thread = (id: string, fields: object = {}) =>
  ({
    id,
    title: id,
    environmentId,
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    settledAt: null,
    archivedAt: null,
    deletedAt: null,
    pinnedAt: null,
    snoozedUntil: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    latestRun: null,
    runtime: null,
    pullRequests: [],
    source: { botId: felix.id },
    lineage: { parentThreadId: null, relationshipToParent: null },
    ...fields,
  }) as object as BotThread;
const subagent = (id: string, parent: string, fields: object = {}) =>
  thread(id, {
    source: {},
    lineage: { parentThreadId: parent, relationshipToParent: "subagent" },
    ...fields,
  });
const created = (day: number) => ({ createdAt: `2026-12-${day}T10:00:00.000Z` });
const tabsOf = (shells: ReadonlyArray<BotThread>) =>
  botTabs({ shells, environmentId, bot: felix, now });
const idsOf = (list: ReadonlyArray<{ readonly thread: BotThread }>) =>
  list.map((entry) => entry.thread.id);

describe("conversationOfBot", () => {
  const said = (id: string, fields: object = {}) =>
    thread(id, { latestUserMessageAt: now, ...fields });
  const empty = (id: string, fields: object = {}) =>
    thread(id, {
      latestUserMessageAt: null,
      source: { botId: felix.id, latestVisibleMessage: null, deletedAt: null },
      ...fields,
    });
  const main = (fields: object = {}) =>
    empty("main", { projectId: "scratch", source: empty("main").source, ...fields });
  const opens = (shells: ReadonlyArray<BotThread>, without: ReadonlyArray<string> = []) =>
    conversationOfBot({
      shells,
      environmentId,
      bot: felix,
      now,
      isOrdinaryProject: (projectId) => projectId === "pottery",
      without: new Set(without.map((id) => ThreadId.make(id))),
    });

  it("opens the main chat once something was said there, else the first tab where it was", () => {
    const tabs = [empty("new", created(20)), said("mid", created(15)), said("old", created(11))];
    expect(opens([main({ latestUserMessageAt: now }), ...tabs])).toBe("main");
    expect(opens([main(), ...tabs])).toBe("mid");
    expect(opens(tabs)).toBe("mid");
    expect(opens([main(), empty("new")])).toBeNull();
    expect(opens([main()])).toBeNull();
    expect(opens([])).toBeNull();
  });

  it("counts a thread in line, one an agent wrote in, and one that ran", () => {
    const { source } = empty("a");
    expect(opens([main(), empty("a", { latestRun: { status: "running" } })])).toBe("a");
    expect(
      opens([main(), empty("a", { source: { ...source, queue: { hold: { type: "place" } } } })]),
    ).toBe("a");
    expect(opens([main(), empty("a", { source: { ...source, latestVisibleMessage: {} } })])).toBe(
      "a",
    );
  });

  it("skips the threads being closed, and a main chat that is no longer the bot's", () => {
    const tabs = [said("new", created(20)), said("old", created(11))];
    expect(opens([main(), ...tabs], ["new"])).toBe("old");
    expect(opens([main(), ...tabs], ["new", "old"])).toBeNull();
    const talked = { latestUserMessageAt: now };
    expect(opens([main({ ...talked, projectId: "pottery" }), said("new")])).toBe("new");
    expect(opens([main({ ...talked, archivedAt: now }), said("new")])).toBe("new");
    expect(
      opens([main({ ...talked, source: { ...main().source, botId: nour.id } }), said("new")]),
    ).toBe("new");
  });
});

describe("withUnsentChats", () => {
  it("puts each chat where its thread will be once sent", () => {
    const { tabs } = tabsOf([
      thread("pinned", { ...created(10), pinnedAt: now }),
      thread("new", created(20)),
      thread("old", created(11)),
    ]);
    const chat = (id: string, day: number) => ({
      id: ThreadId.make(id),
      draftId: DraftId.make(`draft-${id}`),
      ...created(day),
    });
    const ids = withUnsentChats(tabs, [chat("b", 15), chat("a", 25), chat("c", 10)]).map((tab) =>
      "draftId" in tab ? tab.id : tab.thread.id,
    );
    expect(ids).toEqual(["pinned", "a", "new", "b", "old", "c"]);
    // The same place as when the chats are threads.
    const sent = [thread("a", created(25)), thread("b", created(15)), thread("c", created(10))];
    expect(idsOf(tabsOf([...tabs.map((tab) => tab.thread), ...sent]).tabs)).toEqual(ids);
    expect(withUnsentChats([], [chat("a", 25)])).toHaveLength(1);
  });
});

describe("botTabs", () => {
  it("puts pinned threads first, then the newest, and leaves the main chat out", () => {
    const { tabs } = tabsOf([
      thread("main"),
      thread("old", created(11)),
      thread("pinned", { ...created(10), pinnedAt: now }),
      thread("new", created(20)),
      thread("nour's", { source: { botId: nour.id } }),
    ]);
    expect(idsOf(tabs)).toEqual(["pinned", "new", "old"]);
  });

  it("keeps the order when a thread changes its state, title or last activity", () => {
    const before = [thread("a", created(12)), thread("b", created(11)), thread("c", created(10))];
    const after = [
      thread("c", { ...created(10), title: "Renamed", hasPendingUserInput: true, updatedAt: now }),
      ...before.slice(0, 2),
    ];
    expect(idsOf(tabsOf(after).tabs)).toEqual(idsOf(tabsOf(before).tabs));
  });

  it("files settled and snoozed threads as closed", () => {
    const { tabs, closed } = tabsOf([
      thread("open"),
      thread("settled", { settledAt: "2026-12-12T10:00:00.000Z" }),
      thread("settled later", { settledAt: "2026-12-13T10:00:00.000Z" }),
      thread("snoozed", { snoozedUntil: "2026-12-31T12:00:00.000Z" }),
      thread("woken", { snoozedUntil: "2026-12-29T12:00:00.000Z" }),
      thread("archived", { archivedAt: now }),
    ]);
    expect(new Set(idsOf(tabs))).toEqual(new Set(["open", "woken"]));
    expect(closed.map(({ id }) => id)).toEqual(["snoozed", "settled later", "settled"]);
  });

  it("shows a subagent under its thread, and gives a tab to one whose thread is closed", () => {
    const { tabs, subagents } = tabsOf([
      thread("open"),
      subagent("helper", "open", { hasPendingUserInput: true }),
      thread("settled", { settledAt: now }),
      subagent("left", "settled"),
    ]);
    expect(idsOf(subagents)).toEqual(["helper"]);
    // The thread's icon shows what waits under it.
    expect(tabs.find((tab) => tab.thread.id === "open")?.status.id).toBe("helper");
    expect(tabs.find((tab) => tab.thread.id === "left")?.under).toEqual({ title: "settled" });
  });
});

it("finds the bot of a thread that names none", () => {
  const shells = [thread("open"), subagent("helper", "open"), thread("alone", { source: {} })];
  const holding = (id: string) =>
    botHolding(shells, environmentId, [nour, felix], ThreadId.make(id))?.id ?? null;
  expect(holding("helper")).toBe(felix.id);
  expect(holding("alone")).toBeNull();
  // Its page keeps the bot's tabs while the server archives it.
  expect(
    botHolding(
      shells.map((shell) => (shell.id === "open" ? { ...shell, archivedAt: now } : shell)),
      environmentId,
      [nour, felix],
      ThreadId.make("open"),
    )?.id,
  ).toBe(felix.id);
});

describe("otherThreads", () => {
  const threads = tabsOf([
    thread("Glaze", created(20)),
    thread("Prices", created(19)),
    thread("Photos", { ...created(18), hasPendingUserInput: true }),
    thread("Agenda", { ...created(17), group: { id: "g", name: "Classes" } }),
    subagent("Idle helper", "Glaze"),
    subagent("Asking helper", "Glaze", { hasPendingUserInput: true }),
  ]);
  const list = (query = "") =>
    idsOf(otherThreads({ ...threads, shownIds: new Set(["Glaze"]), query }));

  it("lists what has no tab, with the threads that wait for you first", () => {
    expect(list()).toEqual(["Photos", "Asking helper", "Prices", "Agenda"]);
  });

  it("lists a group whole and together, even its threads that have a tab", () => {
    const group = { id: "g", name: "Classes" };
    const { tabs, subagents } = tabsOf([
      thread("Evening", { ...created(20), group }),
      thread("Prices", created(19)),
      thread("Summer", { ...created(18), group }),
      thread("Photos", created(17)),
    ]);
    const shownIds = new Set(["Evening", "Prices"]);
    const blocks = threadBlocks(otherThreads({ tabs, subagents, shownIds, query: "" }));
    expect(blocks.map((block) => [block.group?.name ?? null, idsOf(block.entries)])).toEqual([
      ["Classes", ["Evening", "Summer"]],
      [null, ["Photos"]],
    ]);
  });

  it("searches all the bot's threads, by title or group", () => {
    expect(list(" glaze ")).toEqual(["Glaze"]);
    expect(list("helper")).toEqual(["Asking helper", "Idle helper"]);
    expect(list("classes")).toEqual(["Agenda"]);
    expect(list("nothing")).toEqual([]);
  });
});

describe("fitTabs", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const widths = new Map(ids.map((id) => [id, 98]));
  const shown = (available: number, ...keep: ReadonlyArray<string>) =>
    fitTabs({ ids, widths, available, keep }).join("");

  it("shows the first tabs that fit", () => {
    expect(shown(500)).toBe("abcde");
    expect(shown(499)).toBe("abcd");
    expect(shown(300, "b")).toBe("abc");
  });

  it("gives the last place to a kept tab that does not fit", () => {
    expect(shown(300, "e")).toBe("abe");
    expect(shown(300, "a", "e")).toBe("abe");
    expect(shown(300, "d", "e")).toBe("ade");
  });

  it("always shows the open tab, even alone in a row too narrow for it", () => {
    expect(shown(100, "c", "e")).toBe("c");
    expect(shown(40, "c")).toBe("c");
  });
});

describe("arrangeThreadTabMenu", () => {
  const items = buildThreadActionMenuItems({
    canOperate: true,
    canFind: true,
    canPopout: true,
    grouped: true,
    groups: [],
    bots: { current: felix.id, choices: [], busy: false },
    branch: "evening-class",
    isPinned: false,
    isSettled: false,
    autoSettleEnabled: true,
    isSnoozed: false,
    canSnoozeNow: true,
    isRegeneratingTitle: false,
    isRunning: false,
    hasCompletedRun: true,
    supports: {
      settlement: true,
      autoSettleOptOut: true,
      snooze: true,
      pinning: true,
      titleRegeneration: true,
    },
    snoozePresets: [],
    canContinueElsewhere: true,
    canMoveWorkspace: true,
    canTurnIntoProject: true,
  });
  const arranged = arrangeThreadTabMenu(items);

  it("loses no action", () => {
    expect(arranged.map((item) => item.id).toSorted()).toEqual(
      items.map((item) => item.id).toSorted(),
    );
  });

  it("starts with the thread, then where it belongs, then finding and removing it", () => {
    const starts = arranged.filter((item, index) => index === 0 || item.separatorBefore === true);
    expect(starts.map((item) => item.id)).toEqual(["rename", "bots", "find"]);
    expect(arranged.at(-1)?.id).toBe("delete");
  });

  it("keeps an action it does not know", () => {
    const unknown = { id: "later", label: "" } as object as ContextMenuItem<ThreadActionMenuId>;
    expect(arrangeThreadTabMenu([unknown])).toEqual([unknown]);
  });
});
