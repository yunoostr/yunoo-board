import {
  BotId,
  type EnvironmentId,
  IsoDateTime,
  ProjectId,
  type YunooIssue,
  YunooIssueId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  type EnvironmentYunooIssue,
  issueTimeline,
  issuesForListFilters,
  parseLabels,
  safePullRequestUrl,
  stopsBotTask,
} from "@yunoo/client-runtime/yunoo-issues";
import {
  DEFAULT_YUNOO_ISSUE_VIEWS,
  NO_YUNOO_ISSUE_FILTERS,
  findEnvironmentIssue,
  groupIssuesByStatus,
  hasSeveralIssueEnvironments,
  issueMatchesFilters,
  legacyYunooIssueTarget,
  sameYunooIssueFilters,
} from "./yunooIssues.logic";

const decodeIssueId = Schema.decodeSync(YunooIssueId);
const decodeProjectId = Schema.decodeSync(ProjectId);
const decodeDate = Schema.decodeSync(IsoDateTime);
const decodeBotId = Schema.decodeSync(BotId);

const issue = (id: string, overrides: Partial<YunooIssue> = {}): YunooIssue => ({
  id: decodeIssueId(id),
  projectId: decodeProjectId("project:one"),
  number: 1,
  identifier: `YUN-${id}`,
  title: id,
  description: "",
  status: "todo",
  priority: "none",
  assignee: null,
  labels: [],
  createdBy: { type: "owner" },
  pullRequestUrl: null,
  createdAt: decodeDate("2026-12-10T09:00:00.000Z"),
  updatedAt: decodeDate("2026-12-10T09:00:00.000Z"),
  ...overrides,
});

describe("issueMatchesFilters", () => {
  const todo = issue("todo");
  const done = issue("done", { status: "done" });
  const backlog = issue("backlog", { status: "backlog" });
  const botIssue = issue("bot", {
    status: "in_review",
    priority: "urgent",
    labels: ["bug"],
    assignee: { type: "bot", botId: decodeBotId("arthur") },
  });
  const mine = issue("mine", { priority: "urgent", assignee: { type: "owner" } });
  const all = [todo, done, backlog, botIssue, mine];
  const titles = (filters: Partial<typeof NO_YUNOO_ISSUE_FILTERS>) =>
    all
      .filter((entry) => issueMatchesFilters(entry, { ...NO_YUNOO_ISSUE_FILTERS, ...filters }))
      .map((entry) => entry.title);

  it("keeps the issues each default view is for", () => {
    const view = (key: string) =>
      titles(DEFAULT_YUNOO_ISSUE_VIEWS.find((entry) => entry.key === key)?.filters ?? {});
    expect(view("all")).toEqual(["todo", "done", "backlog", "bot", "mine"]);
    expect(view("active")).toEqual(["todo", "bot", "mine"]);
    expect(view("backlog")).toEqual(["backlog"]);
    expect(view("bots")).toEqual(["bot"]);
  });

  it("matches one value of each facet, with Me and the bots apart", () => {
    expect(titles({ priority: ["urgent"] })).toEqual(["bot", "mine"]);
    expect(titles({ priority: ["urgent"], assignee: [{ type: "owner" }] })).toEqual(["mine"]);
    expect(titles({ assignee: [{ type: "bot", botId: decodeBotId("arthur") }] })).toEqual(["bot"]);
    expect(titles({ assignee: [{ type: "owner" }, { type: "bots" }] })).toEqual(["bot", "mine"]);
    expect(titles({ labels: ["bug", "ui"] })).toEqual(["bot"]);
    expect(
      titles({ createdBy: [{ type: "owner" }], projectIds: [decodeProjectId("other")] }),
    ).toEqual([]);
  });
});

describe("sameYunooIssueFilters", () => {
  it("ignores the order of the values", () => {
    const left = { ...NO_YUNOO_ISSUE_FILTERS, status: ["todo", "done"] as const };
    expect(sameYunooIssueFilters(left, { ...left, status: ["done", "todo"] })).toBe(true);
    expect(sameYunooIssueFilters(left, { ...left, status: ["todo"] })).toBe(false);
    expect(sameYunooIssueFilters(left, NO_YUNOO_ISSUE_FILTERS)).toBe(false);
  });
});

describe("groupIssuesByStatus", () => {
  it("lists started work first, skips empty statuses and puts urgent issues on top", () => {
    const groups = groupIssuesByStatus([
      issue("a", { status: "done" }),
      issue("b", { status: "in_progress", priority: "low" }),
      issue("c", { status: "in_progress", priority: "urgent" }),
      issue("d", { status: "backlog" }),
    ]);
    expect(groups.map((group) => group.status)).toEqual(["in_progress", "backlog", "done"]);
    expect(groups[0]?.issues.map((entry) => entry.title)).toEqual(["c", "b"]);
  });
});

describe("parseLabels", () => {
  it("splits on commas and drops blanks and repeats", () => {
    expect(parseLabels(" bug, ui,, bug ,")).toEqual(["bug", "ui"]);
  });
});

describe("safePullRequestUrl", () => {
  it("keeps http and https links only", () => {
    expect(safePullRequestUrl("https://github.com/a/b/pull/1")).toBe(
      "https://github.com/a/b/pull/1",
    );
    expect(safePullRequestUrl("http://localhost:3000/pr/2")).toBe("http://localhost:3000/pr/2");
    expect(safePullRequestUrl("javascript:alert(1)")).toBeNull();
    expect(safePullRequestUrl("not a url")).toBeNull();
    expect(safePullRequestUrl(null)).toBeNull();
  });
});

describe("issueTimeline", () => {
  it("mixes comments and changes by date", () => {
    const comment = (id: string, createdAt: string) => ({
      id,
      author: { type: "owner" as const },
      body: id,
      createdAt: decodeDate(createdAt),
    });
    const change = (id: string, createdAt: string) => ({
      id,
      actor: { type: "owner" as const },
      change: { field: "status" as const, from: "todo" as const, to: "done" as const },
      createdAt: decodeDate(createdAt),
    });
    const timeline = issueTimeline(
      [comment("c1", "2026-12-10T10:00:00.000Z")],
      [change("a1", "2026-12-10T09:00:00.000Z"), change("a2", "2026-12-10T11:00:00.000Z")],
    );
    expect(timeline.map((item) => item.entry.id)).toEqual(["a1", "c1", "a2"]);
  });
});

describe("stopsBotTask", () => {
  const worked = issue("worked", { assignee: { type: "bot", botId: decodeBotId("arthur") } });
  it("is true when closing an open issue a bot works on", () => {
    expect(stopsBotTask(worked, "done")).toBe(true);
    expect(stopsBotTask(worked, "canceled")).toBe(true);
  });
  it("is false for other moves, closed issues and issues without a bot", () => {
    expect(stopsBotTask(worked, "in_review")).toBe(false);
    expect(stopsBotTask({ ...worked, status: "done" }, "canceled")).toBe(false);
    expect(stopsBotTask(issue("mine", { assignee: { type: "owner" } }), "done")).toBe(false);
  });
});

const MAC = "mac" as EnvironmentId;
const VPS = "vps" as EnvironmentId;
const inEnvironment = (environmentId: EnvironmentId, id: string): EnvironmentYunooIssue => ({
  ...issue(id),
  environmentId,
});

describe("environment issues", () => {
  const twins = [inEnvironment(MAC, "same"), inEnvironment(VPS, "same")];

  it("keeps two issues of the same id apart by their environment", () => {
    expect(findEnvironmentIssue(twins, VPS, "same")?.environmentId).toBe(VPS);
    expect(findEnvironmentIssue(twins, MAC, "same")?.environmentId).toBe(MAC);
    expect(findEnvironmentIssue(twins, MAC, "YUN-same")?.environmentId).toBe(MAC);
    expect(findEnvironmentIssue(twins, "gone", "same")).toBeUndefined();
  });

  it("names the environment only when the issues come from several", () => {
    expect(hasSeveralIssueEnvironments(twins)).toBe(true);
    expect(hasSeveralIssueEnvironments([twins[0]!, inEnvironment(MAC, "other")])).toBe(false);
    expect(hasSeveralIssueEnvironments([])).toBe(false);
  });
});

describe("legacyYunooIssueTarget", () => {
  const base = {
    issues: [inEnvironment(VPS, "a"), inEnvironment(VPS, "same"), inEnvironment(MAC, "same")],
    loaded: true,
    answered: [MAC, VPS],
    primaryEnvironmentId: MAC as EnvironmentId | null,
    issueId: "same",
    gaveUp: false,
  };
  const target = (overrides: Partial<typeof base>) =>
    legacyYunooIssueTarget({ ...base, ...overrides });

  it("goes to the issue of the primary environment", () => {
    expect(target({})).toMatchObject({ kind: "issue", issue: { environmentId: MAC } });
  });

  it("goes to the only issue of that id when the primary has none", () => {
    expect(target({ issueId: "a" })).toMatchObject({
      kind: "issue",
      issue: { environmentId: VPS },
    });
  });

  it("waits for the primary environment, until it gives up", () => {
    const pending = { issues: [inEnvironment(VPS, "a")], answered: [VPS], issueId: "a" };
    expect(target(pending)).toEqual({ kind: "waiting" });
    expect(target({ ...pending, gaveUp: true })).toMatchObject({ kind: "issue" });
  });

  it("has nowhere to go when no issue, or several, has that id", () => {
    expect(target({ issueId: "missing" })).toEqual({ kind: "none" });
    expect(target({ primaryEnvironmentId: null })).toEqual({ kind: "none" });
  });
});

describe("issuesForListFilters", () => {
  const open = issue("1", { updatedAt: decodeDate("2026-12-12T09:00:00.000Z") });
  const done = issue("2", { status: "done", assignee: { type: "owner" } });
  const bot = issue("3", {
    title: "Fix the build",
    assignee: { type: "bot", botId: decodeBotId("arthur") },
    createdBy: { type: "bot", botId: decodeBotId("arthur") },
    createdAt: decodeDate("2026-12-11T09:00:00.000Z"),
  });
  const base = { state: "open", involvement: "all", query: "", order: "updated" } as const;
  const ids = (filters: Parameters<typeof issuesForListFilters>[1]) =>
    issuesForListFilters([open, done, bot], filters).map((entry) => entry.id);

  it("splits open from closed and sorts by the chosen date", () => {
    expect(ids(base)).toEqual(["1", "3"]);
    expect(ids({ ...base, order: "created" })).toEqual(["3", "1"]);
    expect(ids({ ...base, state: "closed" })).toEqual(["2"]);
    expect(ids({ ...base, state: "all" })).toHaveLength(3);
  });

  it("filters by who and by text, and finds nothing mentioning me", () => {
    expect(ids({ ...base, state: "all", involvement: "assigned" })).toEqual(["2"]);
    expect(ids({ ...base, state: "all", involvement: "authored" })).toEqual(["1", "2"]);
    expect(ids({ ...base, involvement: "mentioned" })).toEqual([]);
    expect(ids({ ...base, query: "BUILD" })).toEqual(["3"]);
    expect(ids({ ...base, query: "yun-1" })).toEqual(["1"]);
  });
});
