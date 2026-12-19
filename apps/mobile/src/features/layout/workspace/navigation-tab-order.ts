import { msg, type Msg } from "gt-react-native";

export const NAVIGATION_TAB_ORDER = ["bots", "inbox", "more"] as const;
export type NavigationTab = (typeof NAVIGATION_TAB_ORDER)[number];

/**
 * Pages the More tab opens in the workspace itself, with the list and search state the tabs had
 * before. Workflows are built, but nothing opens them while they are a soft launch on web.
 */
const MORE_PAGES = ["pullRequests", "issues", "workflows"] as const;
export type MorePage = (typeof MORE_PAGES)[number];
export const WORKSPACE_TABS = [...NAVIGATION_TAB_ORDER, ...MORE_PAGES] as const;
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

/** The bar's tab a workspace tab belongs to: More holds every page it opens. */
export function navigationTabOf(tab: WorkspaceTab): NavigationTab {
  return tab === "bots" || tab === "inbox" ? tab : "more";
}

export const NAVIGATION_TAB_LABELS: Readonly<Record<NavigationTab, string | Msg>> = {
  bots: msg({ context: "navigation tab, list of bots" })`Bots`,
  inbox: msg({ context: "navigation tab, what needs the user's attention" })`Inbox`,
  more: msg({ context: "navigation tab, the rest of the app" })`More`,
};
