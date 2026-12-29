import {
  isManagedSettingPath,
  type ManagedPolicySummary,
  type ServerSettings,
  type ServerSettingsPatch,
  WORKTREE_CLEANUP_OFFER_SNOOZE_DAYS,
  worktreesFillDisk,
  type WorktreeUsage,
} from "@yunoo/contracts";
import { resolveWorktreeCleanup } from "@yunoo/shared/projectSettings";
import * as DateTime from "effect/DateTime";

const DAY_MS = 86_400_000;
const PATHS = ["worktreeCleanup", "storageCleanup.worktreeOnMerge"];

export const TURN_ON_WORKTREE_CLEANUP: ServerSettingsPatch = {
  storageCleanup: { worktreeOnMerge: true },
};

export const snoozeWorktreeCleanupOffer = (nowMs: number): ServerSettingsPatch => ({
  worktreeCleanupOfferSnoozedUntil: DateTime.formatIso(
    DateTime.makeUnsafe(nowMs + WORKTREE_CLEANUP_OFFER_SNOOZE_DAYS * DAY_MS),
  ),
});

export const isWorktreeCleanupOn = (settings: ServerSettings) =>
  resolveWorktreeCleanup(settings, null).worktreeOnMerge;

/** What turning cleanup on would free now, or null when there is nothing to offer. */
export function reclaimableWorktrees(
  usage: WorktreeUsage,
  settings: ServerSettings,
  policy: ManagedPolicySummary | undefined,
) {
  const { reclaimable } = usage;
  if (reclaimable === null || reclaimable.bytes === 0 || usage.cleaning) return null;
  if (isWorktreeCleanupOn(settings)) return null;
  return PATHS.some((path) => isManagedSettingPath(policy, path)) ? null : reclaimable;
}

/** Whether to bring it up unasked: worktrees fill the disk, and nobody said "Later" this week. */
export function offersWorktreeCleanup(
  usage: WorktreeUsage,
  settings: ServerSettings,
  policy: ManagedPolicySummary | undefined,
  nowMs: number,
) {
  const until = settings.worktreeCleanupOfferSnoozedUntil;
  return (
    worktreesFillDisk(usage) &&
    (until === null || !(Date.parse(until) > nowMs)) &&
    reclaimableWorktrees(usage, settings, policy) !== null
  );
}

/** Cleanup deletes files Git ignores, such as `.env`, unless it was told to keep them. */
export const cleanupDeletesIgnoredFiles = (settings: ServerSettings) =>
  resolveWorktreeCleanup(settings, null).worktreeKeepWhen !== "any-local-files";
