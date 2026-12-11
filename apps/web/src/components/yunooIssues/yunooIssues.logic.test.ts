import { BotId, IsoDateTime, ProjectId, type YunooIssue, YunooIssueId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { groupIssuesByStatus, issueInView, parseLabels } from "./yunooIssues.logic";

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

describe("issueInView", () => {
  const todo = issue("todo");
  const done = issue("done", { status: "done" });
  const backlog = issue("backlog", { status: "backlog" });
  const botIssue = issue("bot", {
    status: "in_review",
    assignee: { type: "bot", botId: decodeBotId("arthur") },
  });
  const all = [todo, done, backlog, botIssue];

  it("keeps the issues each view is for", () => {
    const ids = (view: Parameters<typeof issueInView>[1]) =>
      all.filter((entry) => issueInView(entry, view)).map((entry) => entry.title);
    expect(ids("all")).toEqual(["todo", "done", "backlog", "bot"]);
    expect(ids("active")).toEqual(["todo", "bot"]);
    expect(ids("backlog")).toEqual(["backlog"]);
    expect(ids("bots")).toEqual(["bot"]);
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
