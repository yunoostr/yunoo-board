import type { ThreadPullRequestSnapshot } from "@yunoo/contracts";

export type PullRequestBlocker =
  | "closed"
  | "draft"
  | "checks"
  | "conflict"
  | "remarks"
  | "review"
  | "bot-working";

/**
 * Null when the pull request is ready to merge, else the first reason it is not. What the snapshot
 * does not know counts as not ready: better not to offer a merge than to offer one wrongly.
 *
 * Unresolved review threads count as open remarks even when outdated: GitHub's "require
 * conversation resolution" blocks on them too, and a push does not answer the reviewer.
 */
export function pullRequestBlocker(
  snapshot: ThreadPullRequestSnapshot,
  botWorking: boolean,
  botApprovedHeadSha?: string,
): PullRequestBlocker | null {
  if (snapshot.state !== "open") return "closed";
  if (snapshot.isDraft) return "draft";
  if (snapshot.checksState !== "passing") return "checks";
  if (snapshot.mergeability === "conflicting") return "conflict";
  // Absent when the host does not report review threads or has more than one read counts.
  if (snapshot.unresolvedReviewThreads !== 0) return "remarks";
  // A person's request for changes stands even when a bot approved.
  if (snapshot.reviewDecision === "changes-requested") return "review";
  // Approved on the head commit, on the host or by a bot in Yunoo.
  const head = snapshot.headSha;
  if (head === undefined || (snapshot.approvedHeadSha !== head && botApprovedHeadSha !== head)) {
    return "review";
  }
  if (botWorking) return "bot-working";
  return null;
}
