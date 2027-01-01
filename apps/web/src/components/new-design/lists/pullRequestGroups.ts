import type { PullRequestListSort } from "../../pullRequest/pullRequestListPreferences";
import {
  pullRequestEntryViewer,
  rankPullRequestMatches,
  sortPullRequestGroups,
  type PullRequestGroup,
  type PullRequestGroupKey,
  type PullRequestViewers,
} from "../../pullRequest/pullRequestList.logic";
import {
  comparePullRequestsByRecency,
  type EnvironmentPullRequestEntry,
} from "../../pullRequest/mergedPullRequestList";

type Entry = EnvironmentPullRequestEntry;

const GROUP_ORDER = [
  "waiting",
  "inProgress",
  "merged",
  "closed",
] as const satisfies ReadonlyArray<PullRequestGroupKey>;
type PullRequestPageGroupKey = (typeof GROUP_ORDER)[number];

/**
 * "Waiting on you" holds the open pull requests the person can act on now: theirs, or one that
 * asks for their review, once it left draft and its checks stopped running.
 */
function pullRequestPageGroup(entry: Entry, viewers: PullRequestViewers): PullRequestPageGroupKey {
  if (entry.state === "merged") return "merged";
  if (entry.state === "closed") return "closed";
  if (entry.isDraft || entry.checksState === "pending") return "inProgress";
  if (entry.viewerReviewRequested) return "waiting";
  const viewer = pullRequestEntryViewer(entry, viewers);
  return viewer !== null && entry.author?.login.trim().toLowerCase() === viewer
    ? "waiting"
    : "inProgress";
}

/** The rows as listed, put in the page's own groups and sorted there as the reader asked. */
export function regroupPullRequests(
  groups: ReadonlyArray<PullRequestGroup<Entry>>,
  {
    viewers,
    sort,
    text,
  }: {
    readonly viewers: PullRequestViewers;
    readonly sort: PullRequestListSort;
    readonly text: string;
  },
): ReadonlyArray<PullRequestGroup<Entry>> {
  const listed = groups.flatMap((group) => group.entries);
  // The groups came sorted one by one; "blocked on me" keeps their order, whose rows it ranked.
  const entries =
    text.trim().length > 0
      ? rankPullRequestMatches(listed, text)
      : sort === "blocked"
        ? listed
        : listed.toSorted(comparePullRequestsByRecency);
  const regrouped = GROUP_ORDER.flatMap((key) => {
    const rows = entries.filter((entry) => pullRequestPageGroup(entry, viewers) === key);
    return rows.length === 0 ? [] : [{ key, label: "", entries: rows }];
  });
  return sort === "blocked" ? regrouped : sortPullRequestGroups(regrouped, sort, text);
}

export type PullRequestMissing =
  | "draft"
  | "conflicts"
  | "checksFailed"
  | "checksRunning"
  | "changesRequested"
  | "reviewNeeded"
  | "ready";

/** What an open pull request still needs, the most blocking first. Null when the host did not say. */
export function pullRequestMissing(
  entry: Pick<Entry, "state" | "isDraft" | "mergeability" | "checksState" | "reviewDecision">,
): PullRequestMissing | null {
  if (entry.state !== "open") return null;
  if (entry.isDraft) return "draft";
  if (entry.mergeability === "conflicting") return "conflicts";
  if (entry.checksState === "failing") return "checksFailed";
  if (entry.checksState === "pending") return "checksRunning";
  if (entry.reviewDecision === "changes-requested") return "changesRequested";
  if (entry.reviewDecision === "review-required") return "reviewNeeded";
  return entry.mergeability === "mergeable" && entry.checksState === "passing" ? "ready" : null;
}
