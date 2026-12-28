import { describe, expect, it } from "vite-plus/test";

import { BotId, EnvironmentId, ProjectId } from "@yunoo/contracts";

import {
  botForMenuAction,
  buildThreadActionMenuItems,
  buildThreadGroupMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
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
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });

  it("offers the environment's bots, checks the thread's own, and waits for the work to finish", () => {
    const arthur = BotId.make("arthur");
    const hugo = BotId.make("hugo");
    const choices = [
      { id: arthur, name: "Arthur" },
      { id: hugo, name: "Hugo" },
    ];
    const menu = (busy: boolean) =>
      buildThreadActionMenuItems({ ...baseState, bots: { current: arthur, choices, busy } }).find(
        (item) => item.id === "bots",
      );
    expect(menu(false)?.disabled).toBe(false);
    expect(menu(false)?.children?.map((child) => [child.id, child.checked])).toEqual([
      ["bot:", false],
      ["bot:arthur", true],
      ["bot:hugo", false],
    ]);
    expect(menu(true)).toMatchObject({ disabled: true, detail: "Once the work finishes" });
    expect(botForMenuAction("bot:hugo", choices)).toBe(hugo);
    expect(botForMenuAction("bot:", choices)).toBeNull();
    expect(botForMenuAction("bot:gone", choices)).toBeUndefined();
    expect(botForMenuAction("group:hugo", choices)).toBeUndefined();
  });
});

describe("buildThreadGroupMenuItems", () => {
  const destination = (projectLabel: string, environmentLabel: string | null = null) => ({
    projectRef: {
      environmentId: EnvironmentId.make("local"),
      projectId: ProjectId.make(projectLabel),
    },
    projectLabel,
    environmentLabel,
  });
  const state = { settled: false, canEdit: true, canSettle: true };

  it("starts a thread, settles, renames and ungroups", () => {
    const items = buildThreadGroupMenuItems({ ...state, destinations: [destination("Shop")] });
    expect(items.map((item) => [item.id, item.label])).toEqual([
      ["new-thread:0", "New thread in group"],
      ["settle", "Settle group"],
      ["rename", "Rename group"],
      ["dissolve", "Ungroup threads"],
    ]);
    expect(items.some((item) => item.disabled)).toBe(false);
  });

  it("asks where to start the thread, and reopens a settled group", () => {
    const [start, settle] = buildThreadGroupMenuItems({
      ...state,
      settled: true,
      destinations: [destination("Shop", "Laptop"), destination("Shop", "Server")],
    });
    expect(start?.children?.map((item) => [item.id, item.detail])).toEqual([
      ["new-thread:0", "Laptop"],
      ["new-thread:1", "Server"],
    ]);
    expect(settle?.id).toBe("unsettle");
  });

  it("offers nothing a connection cannot do", () => {
    const items = buildThreadGroupMenuItems({
      settled: false,
      canEdit: false,
      canSettle: false,
      destinations: [],
    });
    expect(items.every((item) => item.disabled)).toBe(true);
  });
});
