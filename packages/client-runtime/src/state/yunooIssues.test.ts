import { IsoDateTime, ProjectId, type YunooIssue, YunooIssueId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { applyYunooIssueEvent } from "./yunooIssues.ts";

const decodeIssueId = Schema.decodeSync(YunooIssueId);
const decodeProjectId = Schema.decodeSync(ProjectId);
const decodeDate = Schema.decodeSync(IsoDateTime);

const issue = (id: string, createdAt: string, title = id): YunooIssue => ({
  id: decodeIssueId(id),
  projectId: decodeProjectId("project:one"),
  number: 1,
  identifier: `YUN-${id}`,
  title,
  description: "",
  status: "todo",
  priority: "none",
  assignee: null,
  labels: [],
  createdBy: { type: "owner" },
  pullRequestUrl: null,
  createdAt: decodeDate(createdAt),
  updatedAt: decodeDate(createdAt),
});

describe("applyYunooIssueEvent", () => {
  const old = issue("old", "2026-12-10T09:00:00.000Z");
  const recent = issue("recent", "2026-12-10T10:00:00.000Z");

  it("keeps issues newest first and replaces an upserted issue in place", () => {
    const snapshot = applyYunooIssueEvent([], { type: "snapshot", issues: [old, recent] });
    expect(snapshot.map((entry) => entry.id)).toEqual(["recent", "old"]);

    const created = issue("new", "2026-12-10T11:00:00.000Z");
    const upserted = applyYunooIssueEvent(snapshot, { type: "upserted", issue: created });
    expect(upserted.map((entry) => entry.id)).toEqual(["new", "recent", "old"]);

    const renamed = applyYunooIssueEvent(upserted, {
      type: "upserted",
      issue: { ...old, title: "Renamed" },
    });
    expect(renamed).toHaveLength(3);
    expect(renamed.find((entry) => entry.id === "old")?.title).toBe("Renamed");
  });
});
