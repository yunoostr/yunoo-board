import type { LinearCustomView, LinearIssue, LinearWorkspace } from "@yunoo/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  applyLinearWorkspaceEvent,
  viewIssuesSignal,
  type LinearWorkspaceCopy,
} from "./linearWorkspace.ts";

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

describe("viewIssuesSignal", () => {
  it("changes with issues and the view's own edits, not with status or other records", () => {
    const view = (updatedAt: string) => ({ id: "view", updatedAt }) as LinearCustomView;
    const withViews = (views: ReadonlyArray<LinearCustomView>) =>
      ({ ...workspace, views }) as LinearWorkspace;
    const source = Atom.make<AsyncResult.AsyncResult<LinearWorkspaceCopy, unknown>>(
      AsyncResult.initial(),
    );
    const registry = AtomRegistry.make();
    const signal = viewIssuesSignal(source, "view");
    let changes = 0;
    registry.subscribe(signal, () => (changes += 1));
    let copy: LinearWorkspaceCopy | null = null;
    const apply = (event: Parameters<typeof applyLinearWorkspaceEvent>[1]) => {
      copy = applyLinearWorkspaceEvent(copy, event);
      if (copy !== null) registry.set(source, AsyncResult.success(copy));
      return changes;
    };

    expect(
      apply({ type: "snapshot", workspace: withViews([view("t1")]), issues: [issue("a")] }),
    ).toBe(1);
    expect(apply({ type: "status", status })).toBe(1);
    expect(
      apply({
        type: "workspace",
        workspace: withViews([view("t1"), { ...view("t9"), id: "other" }]),
      }),
    ).toBe(1);
    expect(apply({ type: "upserted", issues: [issue("b")] })).toBe(2);
    expect(apply({ type: "removed", issueIds: ["a"] })).toBe(3);
    expect(apply({ type: "workspace", workspace: withViews([view("t2")]) })).toBe(4);
  });
});
