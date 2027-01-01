import {
  BotId,
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  SourceControlProviderKind,
  type Bot,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentPullRequestEntry } from "../../pullRequest/mergedPullRequestList";
import { groupByStatus, trackerIssueStatus } from "./issueGroups";
import { linkBots } from "./linkedBots";
import { pullRequestMissing, regroupPullRequests } from "./pullRequestGroups";

const environmentId = EnvironmentId.make("env-1");
const viewers = { "github.com": "octocat" };

function entry(number: number, overrides: Partial<EnvironmentPullRequestEntry> = {}) {
  return {
    environmentId,
    provider: SourceControlProviderKind.make("github"),
    host: "github.com",
    projectId: ProjectId.make("project-1"),
    projectTitle: "atelier",
    repository: "atelier/site",
    number,
    title: `Change ${number}`,
    url: `https://github.com/atelier/site/pull/${number}`,
    author: { login: "someone", name: null, avatarUrl: null },
    headBranch: `branch-${number}`,
    baseBranch: "main",
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    additions: 1,
    deletions: 0,
    createdAt: "2026-07-01T00:00:00Z",
    updatedAt: `2026-07-${String(number).padStart(2, "0")}T00:00:00Z`,
    viewerReviewRequested: false,
    labels: [],
    ...overrides,
  } as EnvironmentPullRequestEntry;
}
const mine = { author: { login: "Octocat", name: null, avatarUrl: null } };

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

  it("lists what is in review first, keeps each group's order and leaves empty ones out", () => {
    const groups = groupByStatus(
      [
        { id: 1, status: "done" as const },
        { id: 2, status: "todo" as const },
        { id: 3, status: "in_review" as const },
        { id: 4, status: "todo" as const },
      ],
      (item) => item.status,
    );
    expect(groups.map(({ status, rows }) => [status, rows.map((row) => row.id)])).toEqual([
      ["in_review", [3]],
      ["todo", [2, 4]],
      ["done", [1]],
    ]);
  });
});

describe("pull request groups", () => {
  const numbers = (groups: ReturnType<typeof regroupPullRequests>) =>
    groups.map((group) => [group.key, group.entries.map((row) => row.number)]);
  const listed = [
    {
      key: "authored" as const,
      label: "",
      entries: [
        entry(1, mine),
        entry(2, { ...mine, isDraft: true }),
        entry(3, { ...mine, checksState: "pending" }),
        entry(4, { ...mine, state: "merged" }),
      ],
    },
    {
      key: "others" as const,
      label: "",
      entries: [entry(5), entry(6, { viewerReviewRequested: true }), entry(7, { state: "closed" })],
    },
  ];

  it("waits on the person for theirs and for the reviews they are asked, once those can be read", () => {
    expect(numbers(regroupPullRequests(listed, { viewers, sort: "updated", text: "" }))).toEqual([
      ["waiting", [6, 1]],
      ["inProgress", [5, 3, 2]],
      ["merged", [4]],
      ["closed", [7]],
    ]);
  });

  it("sorts inside the new groups, across the ones the rows came from", () => {
    const groups = regroupPullRequests(
      [
        { key: "authored", label: "", entries: [entry(1, { ...mine, additions: 9 })] },
        {
          key: "reviewRequested",
          label: "",
          entries: [entry(2, { viewerReviewRequested: true, additions: 40 })],
        },
      ],
      { viewers, sort: "largest", text: "" },
    );
    expect(numbers(groups)).toEqual([["waiting", [2, 1]]]);
  });

  it("names the most blocking thing an open pull request needs, and nothing it does not know", () => {
    expect(
      [
        entry(1, { isDraft: true, mergeability: "conflicting" }),
        entry(1, { mergeability: "conflicting", checksState: "failing" }),
        entry(1, { checksState: "failing", reviewDecision: "changes-requested" }),
        entry(1, { checksState: "pending" }),
        entry(1, { checksState: "passing", reviewDecision: "changes-requested" }),
        entry(1, { checksState: "passing", reviewDecision: "review-required" }),
        entry(1, { checksState: "passing" }),
        entry(1, { checksState: "passing", mergeability: "unknown" }),
        entry(1),
        entry(1, { state: "merged", checksState: "passing" }),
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
      null,
    ]);
  });
});

describe("linked bots", () => {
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

  it("names the bot of the latest thread, and no thread without a bot", () => {
    const { issues, pullRequests } = linkBots(
      [
        { environmentId, source: {}, updatedAt: "2026-07-03T00:00:00Z", issues: [issue] },
        {
          environmentId,
          source: { botId: BotId.make("felix") },
          updatedAt: "2026-07-01T00:00:00Z",
          issues: [issue],
          pullRequests: [{ ...pullRequest, source: "created" }],
        },
        {
          environmentId,
          source: { botId: BotId.make("nour") },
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
});
