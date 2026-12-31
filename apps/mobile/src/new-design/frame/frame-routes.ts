import type { WorkspaceTab } from "../../features/layout/workspace/navigation-tab-order";

type RouteLike = {
  readonly name: string;
  readonly key?: string;
  readonly params?: object | undefined;
};

/** The lists that are tabs in the current design and pages of their own in the new one. */
const LIST_ROUTES = {
  issues: "ListIssues",
  pullRequests: "ListPullRequests",
} as const satisfies Partial<Record<WorkspaceTab, string>>;

/** The decisions already taken: a segment of the Inbox in the current design. */
const INBOX_DECIDED_ROUTE = "ListInboxDecided";

/** The bots by group: the current design has no such page. */
const TEAM_ROUTE = "ListTeam";

type ListTab = keyof typeof LIST_ROUTES;

function isListTab(tab: WorkspaceTab | "settings"): tab is ListTab {
  return tab in LIST_ROUTES;
}

/** The list that holds a page, for the pages that have one. */
const LIST_OF_PAGE: ReadonlyMap<string, string> = new Map([
  ["Issue", LIST_ROUTES.issues],
  ["YunooIssue", LIST_ROUTES.issues],
  ["NewIssue", LIST_ROUTES.issues],
  ["PullRequest", LIST_ROUTES.pullRequests],
  ["InboxItem", INBOX_DECIDED_ROUTE],
  ["Bot", TEAM_ROUTE],
]);

/** Whether a route is a list of the workspace, rather than a page opened from one. */
export function isWorkspaceListRoute(name: string | undefined): boolean {
  return (
    name === "Home" ||
    name === "Settings" ||
    name === LIST_ROUTES.issues ||
    name === LIST_ROUTES.pullRequests ||
    name === INBOX_DECIDED_ROUTE ||
    name === TEAM_ROUTE
  );
}

/** The list route that stays under `page` when it is selected from that list. */
export function listRouteUnder<Route extends RouteLike>(
  routes: readonly Route[],
  page: string,
): Route | undefined {
  const list = LIST_OF_PAGE.get(page);
  return list === undefined ? undefined : routes.find((route) => route.name === list);
}

/** Discussions and the Inbox are the frame's two root tabs; everything else is a page over them. */
export function isFrameRootTab(tab: WorkspaceTab | "settings"): tab is "bots" | "inbox" {
  return tab === "bots" || tab === "inbox";
}

/** The root stack for opening a workspace tab in the new frame. `overlays` stay on top. */
export function frameTabNavigationState<State extends { readonly routes: readonly RouteLike[] }>(
  state: State,
  tab: WorkspaceTab | "settings",
  overlays: readonly RouteLike[] = [],
) {
  const existing = (name: string): RouteLike =>
    state.routes.find((route) => route.name === name) ?? { name };
  const page = tab === "settings" ? "Settings" : isListTab(tab) ? LIST_ROUTES[tab] : undefined;
  const routes = [existing("Home"), ...(page ? [existing(page)] : []), ...overlays];
  return { ...state, index: routes.length - 1, routes };
}

export interface FrameConversion<Route> {
  readonly routes: readonly (Route | { readonly name: string })[];
  readonly tab: WorkspaceTab;
}

/**
 * The same place in the other navigation, when the setting or the window's shape changes while
 * the app is open. A list that is a tab on one side is a route on the other; every other route
 * keeps its key, so an open thread stays open.
 */
export function convertFrame<Route extends RouteLike>(
  routes: readonly Route[],
  selectedTab: WorkspaceTab,
  newFrame: boolean,
): FrameConversion<Route> {
  if (newFrame) {
    if (isFrameRootTab(selectedTab)) return { routes, tab: selectedTab };
    if (!isListTab(selectedTab)) return { routes, tab: "bots" };
    const list = LIST_ROUTES[selectedTab];
    const home = routes.findIndex((route) => route.name === "Home");
    // Settings stands on its own over Home, whichever tab it was opened from.
    if (
      home < 0 ||
      routes.some((route) => isWorkspaceListRoute(route.name) && route.name !== "Home")
    )
      return { routes, tab: "bots" };
    return {
      routes: [...routes.slice(0, home + 1), { name: list }, ...routes.slice(home + 1)],
      tab: "bots",
    };
  }
  const list = (Object.keys(LIST_ROUTES) as ListTab[]).find((tab) =>
    routes.some((route) => route.name === LIST_ROUTES[tab]),
  );
  const decided = routes.some((route) => route.name === INBOX_DECIDED_ROUTE);
  const team = routes.some((route) => route.name === TEAM_ROUTE);
  if (list || decided || team)
    return {
      routes: routes.filter(
        (route) =>
          !isWorkspaceListRoute(route.name) || route.name === "Home" || route.name === "Settings",
      ),
      tab: routes.some((route) => route.name === "Settings")
        ? "more"
        : (list ?? (decided ? "inbox" : "bots")),
    };
  return {
    routes,
    tab: routes.some((route) => route.name === "Settings") ? "more" : selectedTab,
  };
}
