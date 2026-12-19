import { describe, expect, it } from "vite-plus/test";
import { NAVIGATION_TAB_ORDER, navigationTabOf, WORKSPACE_TABS } from "./navigation-tab-order";
import { slotWorkspaceTab, workspaceTabOf, workspaceUsesColumns } from "./workspace-tabs-state";

describe("navigation tabs", () => {
  it("has three fixed tabs, and More holds every page it opens", () => {
    expect(NAVIGATION_TAB_ORDER).toEqual(["bots", "inbox", "more"]);
    expect(WORKSPACE_TABS.map(navigationTabOf)).toEqual([
      "bots",
      "inbox",
      "more",
      "more",
      "more",
      "more",
    ]);
  });

  it("keeps a slot on the page More opened, and on its own list otherwise", () => {
    expect(slotWorkspaceTab("pullRequests", "more")).toBe("pullRequests");
    expect(slotWorkspaceTab("bots", "more")).toBe("more");
    expect(slotWorkspaceTab("pullRequests", "bots")).toBe("bots");
  });

  it("opens the tab a linked page belongs to", () => {
    expect(workspaceTabOf("Thread")).toBe("bots");
    expect(workspaceTabOf(undefined)).toBe("bots");
    expect(navigationTabOf(workspaceTabOf("PullRequest"))).toBe("more");
    expect(navigationTabOf(workspaceTabOf("Issue"))).toBe("more");
  });

  it("pairs only lists that open a page beside them with a detail column", () => {
    expect(WORKSPACE_TABS.filter((tab) => workspaceUsesColumns(tab))).toEqual([
      "bots",
      "pullRequests",
      "issues",
    ]);
  });
});
