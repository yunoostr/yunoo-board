import {
  threadIssueKeyOf,
  type BotId,
  type EnvironmentId,
  type IssueState,
  type PullRequestListEntry,
  type YunooIssueStatus,
} from "@yunoo/contracts";

import type { ShownBot } from "./state/shownBots.ts";
import { threadPullRequestKeyOf, threadPullRequestsOf } from "./threadPullRequests.ts";

/** What waits for the person first, then what is under way; finished work last. */
const ISSUE_GROUP_ORDER: ReadonlyArray<YunooIssueStatus> = [
  "in_review",
  "in_progress",
  "todo",
  "backlog",
  "done",
  "canceled",
];

const OPEN_STATES: ReadonlyMap<string, YunooIssueStatus> = new Map([
  ["in progress", "in_progress"],
  ["started", "in_progress"],
  ["in review", "in_review"],
  ["backlog", "backlog"],
  ["triage", "backlog"],
]);

/**
 * Where a tracker's issue goes among Yunoo's own. A tracker names its open states as it likes: a
 * name this list does not know stays with what is to do, and the row still says it.
 */
export function trackerIssueStatus(state: IssueState): YunooIssueStatus {
  if (state.category === "closed") {
    return state.closeReason === undefined || state.closeReason === "completed"
      ? "done"
      : "canceled";
  }
  const name = state.name
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]+/g, " ");
  return OPEN_STATES.get(name) ?? "todo";
}

const PULL_REQUEST_GROUP_ORDER = ["waiting", "inProgress", "merged", "closed"] as const;
export type PullRequestPageGroup = (typeof PULL_REQUEST_GROUP_ORDER)[number];

/**
 * "Waiting on you" holds the open pull requests the person can act on now: theirs, or one that
 * asks for their review, once it left draft and its checks stopped running. `viewer` is the
 * person's login on the entry's host.
 */
export function pullRequestPageGroup(
  entry: Pick<
    PullRequestListEntry,
    "state" | "isDraft" | "checksState" | "viewerReviewRequested" | "author"
  >,
  viewer: string | null | undefined,
): PullRequestPageGroup {
  if (entry.state !== "open") return entry.state;
  if (entry.isDraft || entry.checksState === "pending") return "inProgress";
  if (entry.viewerReviewRequested) return "waiting";
  const login = viewer?.trim().toLowerCase();
  return login && entry.author?.login.trim().toLowerCase() === login ? "waiting" : "inProgress";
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
  entry: Pick<
    PullRequestListEntry,
    "state" | "isDraft" | "mergeability" | "checksState" | "reviewDecision"
  >,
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

export type ListLine<Item, Group> =
  | { readonly kind: "title"; readonly group: Group; readonly first: boolean }
  | { readonly kind: "item"; readonly item: Item };

/** The groups that hold something, as one list of titles and rows: only what shows is drawn. */
function groupedLines<Item, Group>(
  order: ReadonlyArray<Group>,
  items: ReadonlyArray<Item>,
  groupOf: (item: Item) => Group,
): ReadonlyArray<ListLine<Item, Group>> {
  const byGroup = new Map<Group, Array<ListLine<Item, Group>>>();
  for (const item of items) {
    const group = groupOf(item);
    const rows = byGroup.get(group);
    if (rows) rows.push({ kind: "item", item });
    else byGroup.set(group, [{ kind: "item", item }]);
  }
  return order
    .filter((group) => byGroup.has(group))
    .flatMap((group, index) => [
      { kind: "title" as const, group, first: index === 0 },
      ...byGroup.get(group)!,
    ]);
}

export const issueGroupLines = <Item>(
  items: ReadonlyArray<Item>,
  statusOf: (item: Item) => YunooIssueStatus,
) => groupedLines(ISSUE_GROUP_ORDER, items, statusOf);

export const pullRequestGroupLines = <Item>(
  items: ReadonlyArray<Item>,
  groupOf: (item: Item) => PullRequestPageGroup,
) => groupedLines(PULL_REQUEST_GROUP_ORDER, items, groupOf);

export interface LinkedBot {
  readonly environmentId: EnvironmentId;
  readonly bot: ShownBot;
}

type LinkingThread = Parameters<typeof threadPullRequestsOf>[0] & {
  readonly environmentId: EnvironmentId;
  readonly botId?: BotId | null | undefined;
  readonly updatedAt: string;
  readonly issues?: ReadonlyArray<Parameters<typeof threadIssueKeyOf>[0]> | undefined;
};

/**
 * The bot at work on each issue and pull request: the one whose thread links it, the latest
 * touched thread first.
 */
export function linkBots(
  threads: ReadonlyArray<LinkingThread>,
  bots: ReadonlyArray<LinkedBot>,
): {
  readonly issues: ReadonlyMap<string, LinkedBot>;
  readonly pullRequests: ReadonlyMap<string, LinkedBot>;
} {
  const issues = new Map<string, LinkedBot>();
  const pullRequests = new Map<string, LinkedBot>();
  // A copy sorted in place: Hermes has no `toSorted`.
  const withBot = threads
    .filter((thread) => thread.botId != null)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  for (const thread of withBot) {
    const linked = bots.find(
      (entry) => entry.environmentId === thread.environmentId && entry.bot.id === thread.botId,
    );
    if (linked === undefined) continue;
    for (const link of thread.issues ?? []) {
      const key = threadIssueKeyOf(link);
      if (!issues.has(key)) issues.set(key, linked);
    }
    for (const link of threadPullRequestsOf(thread)) {
      if (link.source === "stack-dismissed") continue;
      const key = threadPullRequestKeyOf(link);
      if (!pullRequests.has(key)) pullRequests.set(key, linked);
    }
  }
  return { issues, pullRequests };
}
