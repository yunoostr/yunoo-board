import { describe, expect, it } from "vite-plus/test";

import { BotId } from "@yunoo/contracts";

import {
  botForMenuAction,
  buildThreadActionMenuItems,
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
