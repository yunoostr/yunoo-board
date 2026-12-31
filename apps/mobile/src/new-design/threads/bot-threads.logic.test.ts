import type { MenuAction } from "@react-native-menu/menu";
import type { BotTask } from "@yunoo/client-runtime/state/botStatus";
import { presentThreadShell, type EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { layoutThreadListV2RowMenuActions } from "../../features/threads/threadListV2";
import { makeRawThreadShell } from "../../test-fixtures";
import { splitBotThreads, submenuOf, threadActionParts } from "./bot-threads.logic";

const now = "2026-12-30T12:00:00.000Z";
const none = ThreadId.make("another");

function task(id: string, overrides: Partial<EnvironmentThreadShell> = {}): BotTask {
  const raw = makeRawThreadShell({
    id: ThreadId.make(id),
    updatedAt: DateTime.makeUnsafe("2026-12-30T09:00:00.000Z"),
  });
  const shell = presentThreadShell(EnvironmentId.make("atelier"), raw);
  return { thread: { ...shell, ...overrides }, children: [], dimmed: false, orphan: null };
}
const tasks = (count: number) => Array.from({ length: count }, (_, index) => task(`t${index}`));
const ids = (list: ReadonlyArray<BotTask>) => list.map(({ thread }) => String(thread.id));

describe("splitBotThreads", () => {
  it("lists the first threads and counts the others", () => {
    const { recent, older } = splitBotThreads(tasks(12), none, now);
    expect(ids(recent)).toEqual(["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"]);
    expect(ids(older)).toEqual(["t8", "t9", "t10", "t11"]);
  });

  it("keeps the open thread and one that waits for an answer in sight, however old", () => {
    const list = [...tasks(9), task("open"), task("asks", { hasPendingUserInput: true })];
    const { recent, older } = splitBotThreads(list, ThreadId.make("open"), now);
    expect(ids(recent).slice(8)).toEqual(["open", "asks"]);
    expect(ids(older)).toEqual(["t8"]);
  });

  it("puts closed and snoozed threads with the older ones", () => {
    const list = [
      task("closed", { settledOverride: "settled" }),
      task("snoozed", { snoozedUntil: "2026-12-31T09:00:00.000Z", snoozedAt: now }),
      task("current"),
    ];
    const { recent, older } = splitBotThreads(list, none, now);
    expect(ids(recent)).toEqual(["current"]);
    expect(ids(older)).toEqual(["closed", "snoozed"]);
  });
});

const titles = { copy: "Copy", move: "Move", more: "More" };
const action = (id: string, subactions?: MenuAction[]): MenuAction => ({
  id,
  title: id,
  ...(subactions ? { subactions } : {}),
});
const leaves = (actions: ReadonlyArray<MenuAction>): ReadonlyArray<string> =>
  actions.flatMap((entry) =>
    entry.subactions ? leaves(entry.subactions) : entry.id === undefined ? [] : [entry.id],
  );

describe("threadActionParts", () => {
  const menu = (nested: boolean) =>
    layoutThreadListV2RowMenuActions({
      nested,
      direct: [
        action("select"),
        action("groups", [
          action("group-join:a"),
          { id: "groups-new", title: "", displayInline: true, subactions: [action("group-new")] },
        ]),
        action("copy-thread"),
        action("copy-thread-id"),
        action("move-workspace"),
        action("settle"),
        action("snooze", [action("snooze:hour"), action("snooze:custom")]),
      ],
      reorder: [action("move-up"), action("move-down")],
      pin: [action("pin")],
      secondary: [
        action("rename"),
        action("mark-unread"),
        action("auto-settle", [action("auto-settle:enabled"), action("auto-settle:disabled")]),
        action("one-added-later"),
        action("archive"),
        action("delete"),
      ],
    });

  it.each([["iOS", true] as const, ["Android", false] as const])(
    "gives the parts of the design for %s's menu",
    (_platform, nested) => {
      const parts = threadActionParts(menu(nested), titles);
      expect(parts.map((part) => part.map(({ id }) => id))).toEqual([
        ["rename", "pin", "mark-unread", "settle", "snooze"],
        ["copy", "move", "more"],
        ["archive", "delete"],
      ]);
      // Every action of the menu can still be reached, but the selection of several threads.
      expect([...leaves(parts.flat())].sort()).toEqual(
        leaves(menu(nested))
          .filter((id) => id !== "select")
          .sort(),
      );
    },
  );

  it("shows a lone action as it is, and flattens a submenu's inner part", () => {
    const [, second] = threadActionParts([action("rename"), action("copy-thread-id")], titles);
    expect(second?.map(({ id }) => id)).toEqual(["copy-thread-id"]);
    const move = threadActionParts(menu(true), titles)[1]![1]!;
    const groups = submenuOf(move)![0]!;
    expect(submenuOf(groups)!.map(({ id }) => id)).toEqual(["group-join:a", "group-new"]);
    expect(submenuOf(action("rename"))).toBeNull();
  });
});

it("lists the threads of a bot's page, where none is open", () => {
  const closed = task("closed", { settledOverride: "settled" });
  const { recent, older } = splitBotThreads([task("current"), closed], null, now);
  expect(ids(recent)).toEqual(["current"]);
  expect(ids(older)).toEqual(["closed"]);
});
