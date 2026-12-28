import type {
  OrchestrationV2ThreadQueueBlocker,
  OrchestrationV2ThreadShell,
  ThreadId,
  ThreadPullRequestLink,
} from "@yunoo/contracts";

import { backgroundWorkHoldsCompletion } from "./orchestrationV2PendingBackgroundWork.ts";
import { visibleThreadPullRequests } from "./threadPullRequests.ts";

/** When the linked pull request merged or closed, or -Infinity if it has not. */
export function linkTerminalAtMs(link: ThreadPullRequestLink): number {
  const snapshot = link.snapshot;
  const value = snapshot?.state === "merged" ? snapshot.mergedAt : snapshot?.closedAt;
  const timestamp = Date.parse(value ?? "");
  return Number.isNaN(timestamp) ? Number.NEGATIVE_INFINITY : timestamp;
}

/** The thread's own pull requests: one linked after its merge or close is a reference, not its work. */
export function ownPullRequestLinks(
  links: ReadonlyArray<ThreadPullRequestLink>,
): ReadonlyArray<ThreadPullRequestLink> {
  return visibleThreadPullRequests(links).filter((link) => {
    if (link.snapshot === null || link.snapshot.state === "open") return true;
    const linkedAtMs = Date.parse(link.linkedAt);
    return Number.isNaN(linkedAtMs) || linkTerminalAtMs(link) >= linkedAtMs;
  });
}

/** `finished`, `unfinished`, or why it will not finish by itself. */
export type ThreadOutcome = "finished" | "unfinished" | OrchestrationV2ThreadQueueBlocker["reason"];

/**
 * The one rule for "this thread is finished", shared by the queue and by thread status pills: its
 * pull requests are merged or, when it has none, it is settled or archived. The end of a turn is
 * not enough. With several pull requests, none may still be open and one must be merged.
 */
export function threadOutcome(
  thread: Pick<
    OrchestrationV2ThreadShell,
    "pullRequests" | "settledOverride" | "archivedAt" | "deletedAt" | "status" | "queue"
  >,
): ThreadOutcome {
  const links = ownPullRequestLinks(thread.pullRequests ?? []);
  const open = links.some((link) => link.snapshot === null || link.snapshot.state === "open");
  const merged = !open && links.some((link) => link.snapshot?.state === "merged");
  if (merged) return "finished";
  if (thread.deletedAt !== null) return "deleted";
  if (links.length > 0 && !open) return "pull_request_closed";
  if (links.length === 0 && (thread.settledOverride === "settled" || thread.archivedAt !== null)) {
    return "finished";
  }
  if (thread.status === "failed" || thread.queue?.hold.type === "start_failed") return "failed";
  return "unfinished";
}

/**
 * Whether the thread holds one of its bot's places. One that finished its turn, failed, asks the
 * user or only waits for another thread gives its place back; else threads waiting for queued ones
 * could hold every place forever.
 */
export function threadIsAtWork(
  thread: Pick<
    OrchestrationV2ThreadShell,
    | "activityRunStatus"
    | "pendingRuntimeRequest"
    | "pendingBackgroundTasks"
    | "blockedOnThreadWait"
    | "deletedAt"
  >,
): boolean {
  if (thread.deletedAt !== null || thread.blockedOnThreadWait === true) return false;
  if (thread.pendingRuntimeRequest !== null && thread.pendingRuntimeRequest.blocking !== false) {
    return false;
  }
  switch (thread.activityRunStatus) {
    case "preparing":
    case "starting":
    case "running":
      return true;
    default:
      return backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []);
  }
}

/**
 * The threads that would wait for each other if `threadId` waited for `waitsFor`, from `threadId`
 * to the one that waits for it, or null when there is no loop.
 */
export function findThreadQueueLoop(
  threadId: ThreadId,
  waitsFor: ReadonlyArray<ThreadId>,
  waitsOf: (threadId: ThreadId) => ReadonlyArray<ThreadId>,
): ReadonlyArray<ThreadId> | null {
  const seen = new Set<ThreadId>();
  const pending = waitsFor.map((next) => [threadId, next]);
  while (pending.length > 0) {
    const path = pending.pop()!;
    const last = path.at(-1)!;
    if (last === threadId) return path.slice(0, -1);
    if (seen.has(last)) continue;
    seen.add(last);
    for (const next of waitsOf(last)) pending.push([...path, next]);
  }
  return null;
}
