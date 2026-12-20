import { describe, expect, it } from "vite-plus/test";
import { NAVIGATION_TAB_ORDER, navigationTabOf, WORKSPACE_TABS } from "./navigation-tab-order";
import {
  firstEnvironmentAdded,
  slotWorkspaceTab,
  tabOpenedByRoute,
  workspaceTabOf,
  workspaceUsesColumns,
} from "./workspace-tabs-state";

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
    expect(workspaceTabOf("Bot")).toBe("bots");
    expect(workspaceTabOf("InboxItem")).toBe("inbox");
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

  it("pairs the Inbox with a detail column only in a split window", () => {
    expect(workspaceUsesColumns("inbox")).toBe(false);
    expect(workspaceUsesColumns("inbox", false, true)).toBe(true);
    expect(workspaceUsesColumns("more", false, true)).toBe(false);
  });

  it("selects the tab a link opens, also between the lists More holds", () => {
    expect(tabOpenedByRoute("Thread", "more")).toBe("bots");
    expect(tabOpenedByRoute("Thread", "bots")).toBeUndefined();
    expect(tabOpenedByRoute("Thread", "inbox")).toBeUndefined();
    expect(tabOpenedByRoute("InboxItem", "bots")).toBe("inbox");
    expect(tabOpenedByRoute("InboxItem", "inbox")).toBeUndefined();
    expect(tabOpenedByRoute("Bot", "more")).toBe("bots");
    expect(tabOpenedByRoute("PullRequest", "inbox")).toBe("pullRequests");
    expect(tabOpenedByRoute("PullRequest", "bots")).toBe("pullRequests");
    expect(tabOpenedByRoute("PullRequest", "issues")).toBe("pullRequests");
    expect(tabOpenedByRoute("PullRequest", "pullRequests")).toBeUndefined();
    expect(tabOpenedByRoute("Issue", "pullRequests")).toBe("issues");
    expect(tabOpenedByRoute("Issue", "more")).toBe("issues");
    expect(tabOpenedByRoute("SettingsArchive", "bots")).toBe("more");
    expect(tabOpenedByRoute("SettingsArchive", "issues")).toBeUndefined();
    expect(tabOpenedByRoute("Home", "issues")).toBeUndefined();
    expect(tabOpenedByRoute(undefined, "bots")).toBeUndefined();
  });

  it("returns to Bots only when the first environment connects", () => {
    expect(firstEnvironmentAdded(false, true)).toBe(true);
    expect(firstEnvironmentAdded(null, true)).toBe(false);
    expect(firstEnvironmentAdded(true, true)).toBe(false);
    expect(firstEnvironmentAdded(true, false)).toBe(false);
    expect(firstEnvironmentAdded(false, false)).toBe(false);
  });
});
