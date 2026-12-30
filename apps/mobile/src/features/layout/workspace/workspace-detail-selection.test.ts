import * as NodeModule from "node:module";
import { describe, expect, it } from "vite-plus/test";
import {
  selectWorkspaceDetail,
  workspaceDetailLinkAction,
  workspaceDetailRouter,
  type WorkspaceDetail,
} from "./workspace-detail-selection";

const require = NodeModule.createRequire(import.meta.url);
const requireFromNative = NodeModule.createRequire(
  require.resolve("@react-navigation/native/package.json"),
);
const requireFromCore = NodeModule.createRequire(
  requireFromNative.resolve("@react-navigation/core/package.json"),
);
const { StackActions, StackRouter } = requireFromCore("@react-navigation/routers") as {
  readonly StackActions: typeof import("@react-navigation/native").StackActions;
  readonly StackRouter: typeof import("@react-navigation/native").StackRouter;
};

const base = StackRouter({});
const router = { ...base, ...workspaceDetailRouter(base) };
const options = {
  routeNames: [
    "Home",
    "Thread",
    "ThreadFiles",
    "PullRequest",
    "PullRequestReviewers",
    "Bot",
    "InboxItem",
    "ListInboxDecided",
    "Settings",
    "SettingsAppearance",
    "GitOverview",
  ],
  routeParamList: {},
  routeGetIdList: {},
};
type State = ReturnType<typeof base.getInitialState>;
type RouterAction = Parameters<typeof base.getStateForAction>[1];

const threadA = { name: "Thread", params: { environmentId: "env", threadId: "a" } } as const;
const threadB = { name: "Thread", params: { environmentId: "env", threadId: "b" } } as const;
const botA = { name: "Bot", params: { environmentId: "env", botId: "a" } } as const;
const botB = { name: "Bot", params: { environmentId: "env", botId: "b" } } as const;
const inboxItem = { name: "InboxItem", params: { environmentId: "env", itemId: "i" } } as const;
const pullRequest = {
  name: "PullRequest",
  params: { environmentId: "env", projectId: "p", repository: "o/r", number: 1, host: "h" },
} as const;

function apply(state: State, action: Parameters<typeof base.getStateForAction>[1]) {
  const next = router.getStateForAction(state, action, options);
  if (!next) throw new Error(`Router rejected ${action.type}`);
  // React Navigation rehydrates every state a router returns, as a stale RESET needs.
  return base.getRehydratedState(next as State, options);
}

function select(
  state: State,
  detail: WorkspaceDetail,
  sheet?: Parameters<typeof selectWorkspaceDetail>[1],
) {
  return apply(state, selectWorkspaceDetail(detail, sheet) as unknown as RouterAction);
}

function push(state: State, name: string, params?: object) {
  return apply(state, StackActions.push(name, params));
}

const home = () => base.getInitialState(options);
const page = (state: State) => ({
  names: state.routes.map((route) => route.name),
  index: state.index,
});

describe("selectWorkspaceDetail", () => {
  it("goes back to the decisions taken from a conversation opened on one of them", () => {
    const decided = push(home(), "ListInboxDecided");
    const onItem = { ...threadA, params: { ...threadA.params, inboxItemId: "i" } };
    expect(page(select(decided, onItem)).names).toEqual(["Home", "ListInboxDecided", "Thread"]);
    expect(page(select(decided, threadA)).names).toEqual(["Home", "Thread"]);
  });

  it("swaps the open thread in place instead of pushing another", () => {
    const first = select(home(), threadA);
    const second = select(first, threadB);
    expect(page(second)).toEqual({ names: ["Home", "Thread"], index: 1 });
    expect(second.routes[1]?.key).toBe(first.routes[1]?.key);
    expect(second.routes[1]?.params).toEqual(threadB.params);
  });

  it.each([
    ["a page drilled into from the thread", (state: State) => push(state, "ThreadFiles")],
    ["a sheet", (state: State) => push(state, "GitOverview")],
  ])("leaves only the selection when %s is on top", (_, drillIn) => {
    const thread = select(home(), threadA);
    const selected = select(drillIn(thread), threadA);
    expect(page(selected)).toEqual({ names: ["Home", "Thread"], index: 1 });
    expect(selected.routes[1]?.key).toBe(thread.routes[1]?.key);
  });

  it("does not pile up a bot's page or its tasks as bots and tasks are opened", () => {
    const bot = select(home(), botA);
    const task = push(bot, "Thread", threadA.params);
    expect(page(task)).toEqual({ names: ["Home", "Bot", "Thread"], index: 2 });
    const reselected = select(task, botA);
    expect(page(reselected)).toEqual({ names: ["Home", "Bot"], index: 1 });
    expect(reselected.routes[1]?.key).toBe(bot.routes[1]?.key);
    const other = select(push(reselected, "Thread", threadB.params), botB);
    expect(page(other)).toEqual({ names: ["Home", "Bot"], index: 1 });
    expect(other.routes[1]?.params).toEqual(botB.params);
  });

  it("puts a task opened from a bot's page on a screen of its own when its row is selected", () => {
    const task = push(select(home(), botA), "Thread", threadA.params);
    const selected = select(task, threadA);
    expect(page(selected)).toEqual({ names: ["Home", "Thread"], index: 1 });
    // UIKit pops only the top screen, so the task's screen cannot stay over the bot's leaving one.
    expect(selected.routes.map((route) => route.key)).not.toContain(task.routes[2]?.key);
  });

  it("swaps an inbox item for the next one and for a thread", () => {
    const item = select(home(), inboxItem);
    const next = select(item, { ...inboxItem, params: { environmentId: "env", itemId: "j" } });
    expect(page(next)).toEqual({ names: ["Home", "InboxItem"], index: 1 });
    expect(next.routes[1]?.key).toBe(item.routes[1]?.key);
    expect(page(select(next, threadA))).toEqual({ names: ["Home", "Thread"], index: 1 });
  });

  it("replaces another tab's page and Settings with the selection", () => {
    const settings = push(push(select(home(), threadA), "Settings"), "SettingsAppearance");
    const selected = select(settings, pullRequest);
    expect(page(selected)).toEqual({ names: ["Home", "PullRequest"], index: 1 });
    expect(selected.routes[0]?.key).toBe(settings.routes[0]?.key);
  });

  it("puts Home under a cold-linked page and a sheet over the selection", () => {
    const cold = apply(home(), { type: "RESET", payload: { index: 0, routes: [pullRequest] } });
    const selected = select(cold, pullRequest, {
      name: "PullRequestReviewers",
      params: pullRequest.params,
    });
    expect(page(selected)).toEqual({
      names: ["Home", "PullRequest", "PullRequestReviewers"],
      index: 2,
    });
  });
});

describe("workspaceDetailLinkAction", () => {
  it("selects a linked thread, pull request, bot or inbox item, and leaves other links alone", () => {
    expect(workspaceDetailLinkAction({ routes: [botA] })).toEqual(selectWorkspaceDetail(botA));
    expect(workspaceDetailLinkAction({ routes: [inboxItem] })).toEqual(
      selectWorkspaceDetail(inboxItem),
    );
    expect(workspaceDetailLinkAction({ routes: [{ name: "Home" }, threadA] })).toEqual(
      selectWorkspaceDetail(threadA),
    );
    expect(workspaceDetailLinkAction({ routes: [pullRequest] })).toEqual(
      selectWorkspaceDetail(pullRequest),
    );
    expect(
      workspaceDetailLinkAction({
        routes: [{ name: "Home" }, { name: "Settings" }, { name: "SettingsAppearance" }],
      }),
    ).toBeUndefined();
  });
});
