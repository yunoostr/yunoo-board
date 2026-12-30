import { describe, expect, it } from "vite-plus/test";

import {
  convertFrame,
  frameTabNavigationState,
  isFrameRootTab,
  isWorkspaceListRoute,
  listRouteUnder,
} from "./frame-routes";

const home = { key: "home", name: "Home" };
const thread = { key: "thread", name: "Thread", params: { threadId: "glaze" } };
const settings = { key: "settings", name: "Settings" };
const labs = { key: "labs", name: "SettingsLabs" };
const issue = { key: "issue", name: "Issue" };
const issues = { key: "issues", name: "ListIssues" };
const pullRequests = { key: "prs", name: "ListPullRequests" };

const names = (routes: readonly { readonly name: string }[]) => routes.map((route) => route.name);

describe("frameTabNavigationState", () => {
  it("shows a root tab on Home alone, with the pages over it gone", () => {
    const next = frameTabNavigationState({ routes: [home, issues, issue] }, "inbox");
    expect(next.routes).toEqual([home]);
    expect(next.index).toBe(0);
  });

  it("opens a list and Settings as pages over Home, so they can be left", () => {
    const state = { routes: [home, thread] };
    expect(names(frameTabNavigationState(state, "issues").routes)).toEqual(["Home", "ListIssues"]);
    expect(names(frameTabNavigationState(state, "pullRequests").routes)).toEqual([
      "Home",
      "ListPullRequests",
    ]);
    expect(names(frameTabNavigationState(state, "settings").routes)).toEqual(["Home", "Settings"]);
  });

  it("keeps the list already open and the sheet over it", () => {
    const sheet = { key: "sheet", name: "IssueLabels" };
    const next = frameTabNavigationState({ routes: [home, issues, issue] }, "issues", [sheet]);
    expect(next.routes).toEqual([home, issues, sheet]);
    expect(next.index).toBe(2);
  });

  it("adds Home under a page a link opened alone", () => {
    expect(names(frameTabNavigationState({ routes: [thread] }, "bots").routes)).toEqual(["Home"]);
  });

  it("only has Discussions and the Inbox as root tabs", () => {
    expect(
      (["bots", "inbox", "more", "issues", "pullRequests", "settings"] as const).filter(
        isFrameRootTab,
      ),
    ).toEqual(["bots", "inbox"]);
  });
});

describe("the team", () => {
  const team = { key: "team", name: "ListTeam" };
  const bot = { key: "bot", name: "Bot" };

  it("stays under the bot it opened", () => {
    expect(isWorkspaceListRoute("ListTeam")).toBe(true);
    expect(listRouteUnder([home, team], "Bot")).toBe(team);
    expect(listRouteUnder([home], "Bot")).toBeUndefined();
  });

  it("goes back to the bots in the current design, which has no such page", () => {
    expect(convertFrame([home, team, bot], "inbox", false)).toEqual({
      routes: [home, bot],
      tab: "bots",
    });
    expect(convertFrame([home, team, settings], "bots", false).tab).toBe("more");
  });
});

describe("convertFrame", () => {
  it("leaves an open thread alone in both directions", () => {
    const routes = [home, thread];
    expect(convertFrame(routes, "inbox", true)).toEqual({ routes, tab: "inbox" });
    expect(convertFrame(routes, "inbox", false)).toEqual({ routes, tab: "inbox" });
  });

  it("turns the selected list into a page under the one it opened", () => {
    const next = convertFrame([home, issue], "issues", true);
    expect(names(next.routes)).toEqual(["Home", "ListIssues", "Issue"]);
    expect(next.routes[2]).toBe(issue);
    expect(next.tab).toBe("bots");
  });

  it("turns a list page back into the selected tab", () => {
    expect(convertFrame([home, issues], "bots", false)).toEqual({ routes: [home], tab: "issues" });
    expect(convertFrame([home, pullRequests, thread], "inbox", false)).toEqual({
      routes: [home, thread],
      tab: "pullRequests",
    });
  });

  it("goes back to the Inbox from the decisions already taken", () => {
    const decided = { key: "decided", name: "ListInboxDecided" };
    const item = { key: "item", name: "InboxItem" };
    expect(convertFrame([home, decided, item], "bots", false)).toEqual({
      routes: [home, item],
      tab: "inbox",
    });
    expect(listRouteUnder([home, decided, item], "InboxItem")).toBe(decided);
    expect(listRouteUnder([home, item], "InboxItem")).toBeUndefined();
  });

  it("keeps the Settings page the switch is on, and gives More back when it goes off", () => {
    const routes = [home, settings, labs];
    expect(convertFrame(routes, "more", true)).toEqual({ routes, tab: "bots" });
    expect(convertFrame(routes, "bots", false)).toEqual({ routes, tab: "more" });
  });

  it("has nothing left to convert once converted", () => {
    const { routes, tab } = convertFrame([home, issue], "issues", true);
    expect(convertFrame(routes, tab, true)).toEqual({ routes, tab });
  });

  it("gives the same routes back, so nothing is reset, when there is no list to move", () => {
    const routes = [home, thread];
    expect(convertFrame(routes, "bots", true).routes).toBe(routes);
    expect(convertFrame(routes, "bots", false).routes).toBe(routes);
    expect(convertFrame([issue], "issues", true).tab).toBe("bots");
  });
});

it("counts the new lists as lists, like Home and Settings", () => {
  expect(
    ["Home", "Settings", "ListIssues", "ListPullRequests", "ListInboxDecided"].every(
      isWorkspaceListRoute,
    ),
  ).toBe(true);
  expect(["Issue", "PullRequest", "Thread", undefined].some(isWorkspaceListRoute)).toBe(false);
});
