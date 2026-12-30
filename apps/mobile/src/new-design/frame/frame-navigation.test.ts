import * as NodeModule from "node:module";
import { describe, expect, it } from "vite-plus/test";

import {
  selectWorkspaceDetail,
  workspaceDetailRouter,
  type WorkspaceDetail,
} from "../../features/layout/workspace/workspace-detail-selection";
import { convertFrame, frameTabNavigationState } from "./frame-routes";

const require = NodeModule.createRequire(import.meta.url);
const requireFromNative = NodeModule.createRequire(
  require.resolve("@react-navigation/native/package.json"),
);
const requireFromCore = NodeModule.createRequire(
  requireFromNative.resolve("@react-navigation/core/package.json"),
);
const { CommonActions, StackActions, StackRouter } = requireFromCore(
  "@react-navigation/routers",
) as Pick<
  typeof import("@react-navigation/native"),
  "CommonActions" | "StackActions" | "StackRouter"
>;

const base = StackRouter({});
const router = { ...base, ...workspaceDetailRouter(base) };
const options = {
  routeNames: [
    "Home",
    "ListIssues",
    "ListPullRequests",
    "Issue",
    "PullRequest",
    "Thread",
    "InboxItem",
    "Settings",
    "SettingsLabs",
  ],
  routeParamList: {},
  routeGetIdList: {},
};
type State = ReturnType<typeof base.getInitialState>;
type RouterAction = Parameters<typeof base.getStateForAction>[1];

function apply(state: State, action: RouterAction) {
  const next = router.getStateForAction(state, action, options);
  if (!next) throw new Error(`Router rejected ${action.type}`);
  return base.getRehydratedState(next as State, options);
}

const select = (state: State, detail: WorkspaceDetail) =>
  apply(state, selectWorkspaceDetail(detail) as unknown as RouterAction);
const openTab = (state: State, tab: Parameters<typeof frameTabNavigationState>[1]) =>
  apply(state, CommonActions.reset(frameTabNavigationState(state, tab) as State));
const convert = (state: State, tab: Parameters<typeof convertFrame>[1], newFrame: boolean) => {
  const { routes } = convertFrame(state.routes, tab, newFrame);
  return routes === state.routes
    ? state
    : apply(state, CommonActions.reset({ ...state, routes, index: routes.length - 1 } as State));
};
const names = (state: State) => state.routes.map((route) => route.name);

const thread = { name: "Thread", params: { environmentId: "env", threadId: "glaze" } } as const;
const issue = (number: string) =>
  ({
    name: "Issue",
    params: {
      environmentId: "env",
      projectId: "pottery",
      tracker: "linear",
      scope: "POT",
      issueKey: number,
    },
  }) as unknown as WorkspaceDetail;

describe("the new frame's stack", () => {
  it("opens an issue over its list and comes back to it, then to the root", () => {
    const list = openTab(base.getInitialState(options), "issues");
    const opened = select(list, issue("1"));
    expect(names(opened)).toEqual(["Home", "ListIssues", "Issue"]);
    const back = apply(opened, StackActions.pop(1));
    expect(back.routes).toEqual(list.routes);
    expect(names(apply(back, StackActions.pop(1)))).toEqual(["Home"]);
  });

  it("drops the list when a thread is selected from elsewhere, such as the palette", () => {
    const list = openTab(base.getInitialState(options), "issues");
    expect(names(select(list, thread))).toEqual(["Home", "Thread"]);
  });

  it("puts a notification's thread over the root, wherever the app was", () => {
    const deep = select(openTab(base.getInitialState(options), "issues"), issue("1"));
    const opened = apply(openTab(deep, "inbox"), StackActions.push("Thread", thread.params));
    expect(names(opened)).toEqual(["Home", "Thread"]);
    expect(opened.routes[1]?.params).toEqual(thread.params);
  });

  it("keeps the open thread's own screen when the setting changes, both ways", () => {
    const open = select(base.getInitialState(options), thread);
    const on = convert(open, "bots", true);
    expect(on.routes[1]).toBe(open.routes[1]);
    expect(convert(on, "bots", false).routes[1]).toBe(open.routes[1]);
  });

  it("keeps the open issue's screen while its list goes in and out of the stack", () => {
    const open = select(base.getInitialState(options), issue("1"));
    const on = convert(open, "issues", true);
    expect(names(on)).toEqual(["Home", "ListIssues", "Issue"]);
    expect(on.routes[2]?.key).toBe(open.routes[1]?.key);
    const off = convert(on, "bots", false);
    expect(names(off)).toEqual(["Home", "Issue"]);
    expect(off.routes[1]?.key).toBe(open.routes[1]?.key);
  });
});
