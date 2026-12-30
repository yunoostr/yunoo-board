import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@yunoo/client-runtime/state/context-window";
import type { ThreadStructure } from "@yunoo/client-runtime/state/models";
import { findLatestTaskList } from "@yunoo/client-runtime/state/thread-execution";
import type { ThreadPullRequestSnapshot, VcsStatusResult } from "@yunoo/contracts";

export type ChangedFiles = {
  /** Null when only the lines are known. */
  readonly files: number | null;
  readonly additions: number;
  readonly deletions: number;
};

/**
 * What the thread changed: what is not committed yet, else what its pull request holds, else what
 * its branch adds. Null when there is nothing, or nothing known.
 */
export function changedFiles(
  git: Pick<VcsStatusResult, "hasWorkingTreeChanges" | "workingTree" | "branchChanges"> | null,
  pullRequest: Pick<ThreadPullRequestSnapshot, "changedFiles" | "additions" | "deletions"> | null,
): ChangedFiles | null {
  if (git?.hasWorkingTreeChanges) {
    const { files, fileCount, insertions, deletions } = git.workingTree;
    return { files: fileCount ?? files.length, additions: insertions, deletions };
  }
  if (pullRequest?.changedFiles) {
    return {
      files: pullRequest.changedFiles,
      additions: pullRequest.additions ?? 0,
      deletions: pullRequest.deletions ?? 0,
    };
  }
  const branch = git?.branchChanges;
  return branch && branch.insertions + branch.deletions > 0
    ? { files: null, additions: branch.insertions, deletions: branch.deletions }
    : null;
}

/** How far the bot is in the list of steps it gave itself last. Null without one. */
export function taskProgress(
  thread: ThreadStructure | null,
): { readonly done: number; readonly total: number } | null {
  const steps = findLatestTaskList(thread)?.steps;
  return steps === undefined
    ? null
    : { done: steps.filter((step) => step.status === "completed").length, total: steps.length };
}

/** How full the model's memory of the conversation is, in percent. Null while nobody knows. */
export function conversationFill(thread: ThreadStructure | null): number | null {
  if (thread === null) return null;
  const provider = thread.providerThreads.find(
    ({ id }) => id === thread.thread.activeProviderThreadId,
  );
  const usage = latestProviderTurnTokenUsage(keptProviderTurns(thread), thread, provider);
  const used = deriveLatestContextWindowSnapshot(
    thread.visibleTurnItems,
    usage,
    provider,
  )?.usedPercentage;
  return used == null ? null : Math.round(used);
}
