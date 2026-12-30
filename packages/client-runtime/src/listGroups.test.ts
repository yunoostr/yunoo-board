import {
  BotId,
  EnvironmentId,
  IssueTrackerKind,
  type Bot,
  type PullRequestListEntry,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  issueGroupLines,
  linkBots,
  pullRequestGroupLines,
  pullRequestMissing,
  pullRequestPageGroup,
  trackerIssueStatus,
} from "./listGroups.ts";

const environmentId = EnvironmentId.make("env-1");

type Entry = Pick<
  PullRequestListEntry,
  | "state"
  | "isDraft"
  | "mergeability"
  | "checksState"
  | "reviewDecision"
  | "viewerReviewRequested"
  | "author"
>;
const entry = (overrides: Partial<Entry> = {}): Entry => ({
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  viewerReviewRequested: false,
  author: { login: "someone", name: null, avatarUrl: null },
  ...overrides,
});

describe("issue groups", () => {
  it("puts a tracker's states among Yunoo's, and one it does not know with what is to do", () => {
    const open = (name: string) => trackerIssueStatus({ category: "open", name });
    expect(["Open", "In Progress", "in_review", "Backlog", "Waiting for clay"].map(open)).toEqual([
      "todo",
      "in_progress",
      "in_review",
      "backlog",
      "todo",
    ]);
    const closed = (closeReason?: string) =>
      trackerIssueStatus({
        category: "closed",
        name: "Closed",
        ...(closeReason === undefined ? {} : { closeReason }),
      });
    expect([closed(), closed("completed"), closed("not_planned")]).toEqual([
      "done",
      "done",
      "canceled",
    ]);
  });

  it("titles what is in review first, keeps each group's order and leaves empty ones out", () => {
    const lines = issueGroupLines(
      [
        { id: 1, status: "done" as const },
        { id: 2, status: "todo" as const },
        { id: 3, status: "in_review" as const },
        { id: 4, status: "todo" as const },
      ],
      (item) => item.status,
    );
    expect(lines.map((line) => (line.kind === "title" ? line.group : line.item.id))).toEqual([
      "in_review",
      3,
      "todo",
      2,
      4,
      "done",
      1,
    ]);
    expect(lines.filter((line) => line.kind === "title" && line.first)).toHaveLength(1);
  });
});

describe("pull request groups", () => {
  it("waits on the person for theirs and for the reviews they are asked, once those can be read", () => {
    const mine = { author: { login: "Octocat", name: null, avatarUrl: null } };
    const rows = [
      entry(mine),
      entry({ ...mine, isDraft: true }),
      entry({ ...mine, checksState: "pending" }),
      entry({ ...mine, state: "merged" }),
      entry(),
      entry({ viewerReviewRequested: true }),
      entry({ state: "closed" }),
    ];
    const lines = pullRequestGroupLines(rows, (row) => pullRequestPageGroup(row, "octocat"));
    expect(
      lines.map((line) => (line.kind === "title" ? line.group : rows.indexOf(line.item))),
    ).toEqual(["waiting", 0, 5, "inProgress", 1, 2, 4, "merged", 3, "closed", 6]);
    expect(pullRequestPageGroup(entry(mine), undefined)).toBe("inProgress");
  });

  it("names the most blocking thing an open pull request needs, and nothing it does not know", () => {
    expect(
      [
        entry({ isDraft: true, mergeability: "conflicting" }),
        entry({ mergeability: "conflicting", checksState: "failing" }),
        entry({ checksState: "failing", reviewDecision: "changes-requested" }),
        entry({ checksState: "pending" }),
        entry({ checksState: "passing", reviewDecision: "changes-requested" }),
        entry({ checksState: "passing", reviewDecision: "review-required" }),
        entry({ checksState: "passing" }),
        entry({ checksState: "passing", mergeability: "unknown" }),
        entry({ state: "merged", checksState: "passing" }),
      ].map(pullRequestMissing),
    ).toEqual([
      "draft",
      "conflicts",
      "checksFailed",
      "checksRunning",
      "changesRequested",
      "reviewNeeded",
      "ready",
      null,
      null,
    ]);
  });
});

it("links the bot of the latest thread, and no thread without a bot", () => {
  const bot = (id: string) => ({ environmentId, bot: { id: BotId.make(id), name: id } as Bot });
  const issue = {
    tracker: IssueTrackerKind.make("github"),
    host: "github.com",
    scope: "atelier/site",
    key: "7",
  };
  const pullRequest = {
    host: "github.com",
    repository: "atelier/site",
    number: 4,
    url: "https://github.com/atelier/site/pull/4",
    linkedAt: "2026-07-01T00:00:00Z",
    snapshot: null,
    stack: null,
  };
  const { issues, pullRequests } = linkBots(
    [
      { environmentId, updatedAt: "2026-07-03T00:00:00Z", issues: [issue] },
      {
        environmentId,
        botId: BotId.make("felix"),
        updatedAt: "2026-07-01T00:00:00Z",
        issues: [issue],
        pullRequests: [{ ...pullRequest, source: "created" }],
      },
      {
        environmentId,
        botId: BotId.make("nour"),
        updatedAt: "2026-07-02T00:00:00Z",
        issues: [issue],
        pullRequests: [{ ...pullRequest, source: "stack-dismissed" }],
      },
    ],
    [bot("felix"), bot("nour")],
  );
  expect([...issues.values()].map((linked) => linked.bot.name)).toEqual(["nour"]);
  expect([...pullRequests.values()].map((linked) => linked.bot.name)).toEqual(["felix"]);
});
