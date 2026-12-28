import { isThreadQueued } from "@yunoo/contracts";
import { backgroundWorkHoldsCompletion } from "@yunoo/shared/orchestrationV2PendingBackgroundWork";
import { ownPullRequestLinks, threadOutcome } from "@yunoo/shared/threadQueue";
import { mFallback, msg, type M } from "gt-i18n";

import {
  resolveThreadConnectionStatus,
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "./models.ts";
import { isLatestRunSettled } from "./threadStatus.ts";

/** What a thread list says of a thread, as one dot. Every thread has exactly one. */
export type ThreadDot =
  /** A question, an approval or a plan waits for the user. */
  | "input"
  /** Its last run failed, or the server could not start it. */
  | "failed"
  /** A run is being set up or runs, or the agent waits for work it left running. */
  | "working"
  /** The server starts it at its turn. */
  | "queued"
  /** Its pull requests are merged or, when it has none, it is settled. */
  | "done"
  /** A pull request is open, not a draft, and nothing runs. */
  | "review"
  /** Its last run was stopped, or it was taken out of the queue before its first one. */
  | "stopped"
  /** The agent answered and nothing runs: no other state is true. */
  | "replied";

export interface ThreadDotState {
  readonly dot: ThreadDot;
  /** What the dot alone would leave out or get wrong. */
  readonly detail: "usage_limit" | "not_started" | null;
  /** Set while the thread's environment is out of reach: the dot is the last one known. */
  readonly connection: "connecting" | "reconnecting" | "offline" | null;
}

export type ThreadDotInput = Pick<
  EnvironmentThreadShell,
  | "hasActionableProposedPlan"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "interactionMode"
  | "latestRun"
  | "runtime"
  | "connectionPhase"
  | "remoteWorking"
  | "pullRequests"
  | "settledOverride"
> & {
  readonly pendingBackgroundTasks?: EnvironmentThreadShell["pendingBackgroundTasks"] | undefined;
  readonly source: Pick<
    EnvironmentThreadShell["source"],
    "archivedAt" | "deletedAt" | "status" | "queue"
  >;
};

function waitsForUser(thread: ThreadDotInput): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    Boolean(thread.pendingSubagentRequest) ||
    // A plan left in a settled thread waits for nobody.
    (thread.interactionMode === "plan" &&
      thread.hasActionableProposedPlan &&
      thread.settledOverride !== "settled" &&
      isLatestRunSettled(thread.latestRun, thread.runtime))
  );
}

function resolveDot(thread: ThreadDotInput): ThreadDot {
  if (waitsForUser(thread)) return "input";
  const active = threadRuntimeIsActive(thread.runtime);
  if (
    thread.source.queue?.hold.type === "start_failed" ||
    (!active && (thread.latestRun?.status === "failed" || thread.runtime?.status === "failed"))
  ) {
    return "failed";
  }
  if (
    active ||
    thread.remoteWorking === true ||
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])
  ) {
    return "working";
  }
  // The server starts no settled thread; reopened, it is back in line.
  if (isThreadQueued(thread.source) && thread.settledOverride !== "settled") return "queued";
  const outcome = threadOutcome({
    ...thread.source,
    pullRequests: thread.pullRequests,
    settledOverride: thread.settledOverride,
  });
  if (outcome === "finished") return "done";
  if (
    ownPullRequestLinks(thread.pullRequests).some(
      ({ snapshot }) => snapshot?.state === "open" && !snapshot.isDraft,
    )
  ) {
    return "review";
  }
  // Not in line any more, and it never ran.
  if (thread.latestRun === null && thread.source.queue != null) return "stopped";
  switch (thread.latestRun?.status) {
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "stopped";
    default:
      return "replied";
  }
}

/**
 * The one rule for a thread's dot, on every client. When several states are true the first wins:
 * input, failed, working, queued, done, review, stopped, replied.
 */
export function resolveThreadDot(thread: ThreadDotInput): ThreadDotState {
  const dot = resolveDot(thread);
  return {
    dot,
    detail:
      dot === "failed" && thread.runtime?.lastErrorClass === "usage_limit"
        ? "usage_limit"
        : dot === "replied" && thread.latestRun === null
          ? "not_started"
          : null,
    connection: resolveThreadConnectionStatus(thread),
  };
}

const DOT_LABELS = {
  input: msg({ context: "a thread's state" })`Waiting for your answer`,
  failed: msg({ context: "a thread's state" })`Failed`,
  working: msg({ context: "a thread's state" })`Working`,
  queued: msg({ context: "a thread's state: it starts by itself at its turn" })`Queued`,
  done: msg({ context: "a thread's state: merged or closed" })`Done`,
  review: msg({ context: "a thread's state: its pull request is open" })`In review`,
  stopped: msg({ context: "a thread's state" })`Stopped`,
  replied: msg({ context: "a thread's state: the agent answered" })`Replied`,
} as const;

const DETAIL_LABELS = {
  usage_limit: msg({ context: "a thread's state" })`Failed: usage limit reached`,
  not_started: msg({ context: "a thread's state: nothing was sent in it yet" })`Not started`,
} as const;

const CONNECTION_LABELS = {
  connecting: msg("Connecting"),
  reconnecting: msg("Reconnecting"),
  offline: msg("Offline"),
} as const;

/** The dot in words, for hover and screen readers. */
export function threadDotLabel(state: ThreadDotState, resolve: M = mFallback): string {
  return [
    resolve(state.detail === null ? DOT_LABELS[state.dot] : DETAIL_LABELS[state.detail]),
    state.connection === null ? null : resolve(CONNECTION_LABELS[state.connection]),
  ]
    .filter((part) => part !== null)
    .join(", ");
}
