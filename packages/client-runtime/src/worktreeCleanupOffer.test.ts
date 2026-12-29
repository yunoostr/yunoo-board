import { DEFAULT_SERVER_SETTINGS, type ServerSettings, type WorktreeUsage } from "@yunoo/contracts";
import { applyServerSettingsPatch } from "@yunoo/shared/serverSettings";
import { describe, expect, it } from "vite-plus/test";

import {
  isWorktreeCleanupOn,
  offersWorktreeCleanup,
  reclaimableWorktrees,
  snoozeWorktreeCleanupOffer,
  TURN_ON_WORKTREE_CLEANUP,
} from "./worktreeCleanupOffer.ts";

const NOW = Date.parse("2026-06-10T12:00:00.000Z");
const DAY_MS = 86_400_000;
const usage: WorktreeUsage = {
  status: "ready",
  cleaning: false,
  count: 10,
  measuredCount: 10,
  bytes: 5,
  reclaimable: { count: 2, bytes: 3 },
  kept: [],
  lastCleanup: null,
};
const offers = (
  overrides: Partial<WorktreeUsage> = {},
  settings: ServerSettings = DEFAULT_SERVER_SETTINGS,
  lockedSettings: string[] = [],
  now = NOW,
) =>
  offersWorktreeCleanup(
    { ...usage, ...overrides },
    settings,
    { organization: "Example", lockedSettings },
    now,
  );

describe("worktree cleanup offer", () => {
  it.each([
    ["10 worktrees", {}, true],
    ["9 small ones", { count: 9 }, false],
    ["one that takes 20 GB", { count: 1, bytes: 20 * 1024 ** 3 }, true],
    ["nothing to free", { reclaimable: { count: 0, bytes: 0 } }, false],
    ["what it frees still unknown", { reclaimable: null }, false],
    ["a cleanup running", { cleaning: true }, false],
  ])("with %s: %s", (_, overrides, expected) => {
    expect(offers(overrides)).toBe(expected);
  });

  it("stops once cleanup is on", () => {
    const settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, TURN_ON_WORKTREE_CLEANUP);
    expect(isWorktreeCleanupOn(settings)).toBe(true);
    expect(offers({}, settings)).toBe(false);
  });

  it("is not made where the organization decides", () => {
    expect(offers({}, DEFAULT_SERVER_SETTINGS, ["storageCleanup.worktreeOnMerge"])).toBe(false);
    expect(offers({}, DEFAULT_SERVER_SETTINGS, ["worktreeCleanup"])).toBe(false);
    expect(offers({}, DEFAULT_SERVER_SETTINGS, ["storageCleanup.logsAfterDays"])).toBe(true);
  });

  it("waits a week after Later, while Settings still says what can be freed", () => {
    const settings = applyServerSettingsPatch(
      DEFAULT_SERVER_SETTINGS,
      snoozeWorktreeCleanupOffer(NOW),
    );
    expect(offers({}, settings, [], NOW + 7 * DAY_MS - 1)).toBe(false);
    expect(offers({}, settings, [], NOW + 7 * DAY_MS)).toBe(true);
    expect(reclaimableWorktrees(usage, settings, undefined)).toEqual({ count: 2, bytes: 3 });
  });
});
