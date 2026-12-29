import type { ArrangedFeedEntry } from "@yunoo/client-runtime/work-log/arrange-thread-feed";
import {
  holdWorktreeSetupSnapshot,
  type HeldWorktreeSetup,
  worktreeSetupSettledTurn,
} from "@yunoo/client-runtime/worktree-setup";
import type { ThreadId, WorktreeSetupSnapshot } from "@yunoo/contracts";

/** A subscription can close or replay an older value during the setup handoff. */
export function resolveWorktreeSetupSnapshot(
  threadId: ThreadId | null,
  latest: WorktreeSetupSnapshot | null | undefined,
  held: HeldWorktreeSetup | null,
): HeldWorktreeSetup | null {
  const previous = held?.snapshot.threadId === threadId ? held : null;
  if (latest === undefined || (latest !== null && latest.threadId !== threadId)) return previous;
  return holdWorktreeSetupSnapshot(previous, latest);
}

function setupWentWrong(snapshot: WorktreeSetupSnapshot): boolean {
  return (
    snapshot.phase === "failed" ||
    snapshot.phase === "cancelled" ||
    (snapshot.phase === "done" &&
      snapshot.stages.some((stage) => stage.id === "setup-script" && stage.status === "failed"))
  );
}

/**
 * Before handoff the full card shows. After it, running setup is a chip on the live line,
 * so the card stays only while no line carries that chip; setup that went wrong shows a summary.
 */
export function worktreeSetupCardMode(
  snapshot: WorktreeSetupSnapshot,
  handedOff: boolean,
  chipCarried: boolean,
): "card" | "summary" | null {
  if (!handedOff) return "card";
  if (snapshot.phase === "running") return chipCarried ? null : "card";
  return setupWentWrong(snapshot) ? "summary" : null;
}

/**
 * The feed row the setup card renders below: the first prompt, or, as on web, the end of the
 * follow-up turn a handed-off setup settled in. -1 when the feed has no prompt yet.
 */
export function resolveWorktreeSetupAnchorIndex(
  feed: ReadonlyArray<ArrangedFeedEntry>,
  handedOffSnapshot: WorktreeSetupSnapshot | null,
): number {
  const userEntries = feed.flatMap((entry, index) =>
    entry.type === "message" && entry.message.role === "user"
      ? [{ index, sentAt: entry.message.createdAt }]
      : [],
  );
  const lateTurn = handedOffSnapshot
    ? worktreeSetupSettledTurn(
        handedOffSnapshot,
        userEntries.map((entry) => entry.sentAt),
      )
    : -1;
  // The live line stays last, below the card.
  const end = feed.at(-1)?.type === "live-status" ? feed.length - 1 : feed.length;
  return lateTurn > 0
    ? (userEntries[lateTurn + 1]?.index ?? end) - 1
    : (userEntries[0]?.index ?? -1);
}
