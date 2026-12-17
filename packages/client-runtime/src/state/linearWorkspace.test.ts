import type { LinearIssue, LinearWorkspace } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applyLinearWorkspaceEvent } from "./linearWorkspace.ts";

const workspace = { viewerId: "usr_me" } as LinearWorkspace;
const issue = (id: string, title = id) => ({ id, title }) as LinearIssue;
const status = { syncedAt: "2026-06-15T12:00:00.000Z", failure: null };

describe("applyLinearWorkspaceEvent", () => {
  it("waits for the snapshot, then applies changes in order", () => {
    expect(applyLinearWorkspaceEvent(null, { type: "status", status })).toBeNull();
    const copy = applyLinearWorkspaceEvent(null, {
      type: "snapshot",
      workspace,
      issues: [issue("a"), issue("b")],
    });
    const withStatus = applyLinearWorkspaceEvent(copy, { type: "status", status });
    const upserted = applyLinearWorkspaceEvent(withStatus, {
      type: "upserted",
      issues: [issue("b", "changed"), issue("c")],
    });
    const removed = applyLinearWorkspaceEvent(upserted, { type: "removed", issueIds: ["a"] });
    expect(removed?.status).toBe(status);
    expect(removed?.issues.map((entry) => [entry.id, entry.title])).toEqual([
      ["b", "changed"],
      ["c", "c"],
    ]);
  });
});
