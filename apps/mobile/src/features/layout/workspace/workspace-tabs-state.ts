import { Atom } from "effect/reactivity";
import { isSettingsRoute } from "../../settings/settings-navigation";
import { navigationTabOf, type NavigationTab, type WorkspaceTab } from "./navigation-tab-order";

export type { WorkspaceTab };
/** Lists with their own search: the searchable tabs and the Settings list. */
export type WorkspaceSearchTab = WorkspaceTab | "settings";
export type WorkspaceSearchMode = "resting" | "active" | "expanded";

/**
 * Settings, Bots, pull requests and issues pair a list with a detail column; the others are one
 * page. The Inbox is one only where the window is split: a phone keeps its item over the list.
 */
export function workspaceUsesColumns(tab: WorkspaceTab, settingsOpen = false, splitView = false) {
  return (
    settingsOpen ||
    tab === "bots" ||
    tab === "pullRequests" ||
    tab === "issues" ||
    (splitView && tab === "inbox")
  );
}

/** Whether a workspace tab searches: the others have no search field to keep state for. */
function searchesItsList(tab: WorkspaceSearchTab) {
  return tab === "bots" || tab === "pullRequests" || tab === "issues" || tab === "settings";
}

export interface WorkspaceTabState {
  readonly query: string;
  readonly searchMode: WorkspaceSearchMode;
  readonly scrollOffset: number;
  readonly searchEntryOffset: number;
}

export interface WorkspaceTabsState {
  readonly selectedTab: WorkspaceTab;
  readonly selectionRevision: number;
  readonly tabs: Readonly<Record<WorkspaceSearchTab, WorkspaceTabState>>;
}

/** What a retained slot of `tab` selects: the page it shows while selected, its own list otherwise. */
export function slotWorkspaceTab(selected: WorkspaceTab, tab: NavigationTab): WorkspaceTab {
  return navigationTabOf(selected) === tab ? selected : tab;
}

/**
 * The tab state as a slot for `tab` sees it: live, except that its own page stays selected, so a
 * retained iOS slot keeps rendering its own page after the user switches away.
 */
export function pinnedWorkspaceTabsAtom(base: Atom.Atom<WorkspaceTabsState>, tab: NavigationTab) {
  return Atom.make((get) => {
    const state = get(base);
    return { ...state, selectedTab: slotWorkspaceTab(state.selectedTab, tab) };
  });
}

function emptyTab(): WorkspaceTabState {
  return { query: "", searchMode: "resting", scrollOffset: 0, searchEntryOffset: 0 };
}

/** The list a workspace page belongs to. */
export function workspaceTabOf(routeName: string | undefined): WorkspaceTab {
  if (routeName === "InboxItem") return "inbox";
  if (routeName === "Issue") return "issues";
  return routeName === "PullRequest" ? "pullRequests" : "bots";
}

/**
 * The tab to select when a link, rather than a tab press, put `routeName` on screen; undefined
 * when the selected tab already holds it. A chat or a bot's page belongs to Bots, an inbox item to
 * the Inbox, a pull request or an issue to its list in More. A chat opened from the Inbox stays
 * over it, so Back returns there.
 */
export function tabOpenedByRoute(
  routeName: string | undefined,
  selected: WorkspaceTab,
): WorkspaceTab | undefined {
  if (routeName === undefined) return undefined;
  if (isSettingsRoute(routeName)) return navigationTabOf(selected) === "more" ? undefined : "more";
  if (
    routeName !== "Thread" &&
    routeName !== "Bot" &&
    routeName !== "InboxItem" &&
    routeName !== "PullRequest" &&
    routeName !== "Issue"
  )
    return undefined;
  if (routeName === "Thread" && selected === "inbox") return undefined;
  const tab = workspaceTabOf(routeName);
  return tab === selected ? undefined : tab;
}

/**
 * Whether the first environment just connected: the app showed its welcome screen with none, and
 * it opens on Bots, not on the tab last remembered. `before` is null until connections are known.
 */
export function firstEnvironmentAdded(before: boolean | null, after: boolean) {
  return before === false && after;
}

export function initialWorkspaceTabsState(selectedTab: WorkspaceTab = "bots"): WorkspaceTabsState {
  return {
    selectedTab,
    selectionRevision: 0,
    tabs: {
      bots: emptyTab(),
      inbox: emptyTab(),
      more: emptyTab(),
      pullRequests: emptyTab(),
      issues: emptyTab(),
      workflows: emptyTab(),
      settings: emptyTab(),
    },
  };
}

export type WorkspaceTabsAction =
  | { readonly type: "select"; readonly tab: WorkspaceTab }
  | { readonly type: "search"; readonly tab?: WorkspaceSearchTab }
  | { readonly type: "query"; readonly query: string; readonly tab?: WorkspaceSearchTab }
  | { readonly type: "expand"; readonly tab?: WorkspaceSearchTab }
  | { readonly type: "cancel"; readonly tab?: WorkspaceSearchTab; readonly scrollToTop?: boolean }
  | { readonly type: "scroll"; readonly tab: WorkspaceSearchTab; readonly offset: number };

export function workspaceTabsReducer(
  state: WorkspaceTabsState,
  action: WorkspaceTabsAction,
): WorkspaceTabsState {
  if (action.type === "select")
    return action.tab === state.selectedTab
      ? state
      : {
          ...state,
          selectedTab: action.tab,
          selectionRevision: state.selectionRevision + 1,
        };
  const tab = action.tab ?? state.selectedTab;
  if (!searchesItsList(tab)) return state;
  const current = state.tabs[tab];
  let next: WorkspaceTabState;
  switch (action.type) {
    case "search":
      next = {
        ...current,
        searchMode: "active",
        searchEntryOffset:
          current.searchMode === "resting" ? current.scrollOffset : current.searchEntryOffset,
      };
      break;
    case "query":
      next = { ...current, query: action.query };
      break;
    case "expand":
      if (current.searchMode === "resting") return state;
      next = { ...current, searchMode: "expanded" };
      break;
    case "cancel":
      next = {
        ...current,
        query: "",
        searchMode: "resting",
        scrollOffset: action.scrollToTop ? 0 : current.searchEntryOffset,
        searchEntryOffset: action.scrollToTop ? 0 : current.searchEntryOffset,
      };
      break;
    case "scroll":
      if (current.scrollOffset === action.offset) return state;
      next = { ...current, scrollOffset: action.offset };
      break;
  }
  return { ...state, tabs: { ...state.tabs, [tab]: next } };
}

/**
 * iOS 27's integrated search X closes the field with only a blur, leaving `expanded`.
 * An empty one has nothing to restore, except where the caller keeps it open (the Duo).
 */
export function shouldRestoreNativeSearch(tab: WorkspaceTabState, keepsEmptySearchOpen: boolean) {
  if (tab.searchMode === "resting") return false;
  return tab.searchMode === "active" || tab.query !== "" || keepsEmptySearchOpen;
}

export const WORKSPACE_TOOLBAR = { height: 48, expandedGap: 10, edge: 16, gap: 8 };
export const WORKSPACE_DOCK = { height: 48, tabsWidth: 176, gap: 12, bottomGap: 6 };

export function workspaceDockBottomClearance(input: {
  readonly bottomInset: number;
  readonly keyboardHeight: number;
}) {
  return 64 + Math.max(input.bottomInset, input.keyboardHeight) + 16;
}

export function workspaceSearchBottomClearance(input: {
  readonly bottomInset: number;
  readonly bottomBarInset?: number;
  readonly keyboardHeight: number;
}) {
  const bottom = input.bottomBarInset ?? Math.max(input.bottomInset, 12);
  // AboveKeyboard lifts the field to an 8-point gap above the keyboard.
  return (
    Math.max(bottom, input.keyboardHeight > 0 ? input.keyboardHeight + 8 : 0) +
    WORKSPACE_TOOLBAR.height +
    16
  );
}

export function workspaceToolbarHeight(mode: WorkspaceSearchMode): number {
  return mode === "expanded"
    ? WORKSPACE_TOOLBAR.height * 2 + WORKSPACE_TOOLBAR.expandedGap
    : WORKSPACE_TOOLBAR.height;
}

export const NATIVE_WORKSPACE_TAB_SLOTS = ["first", "second", "third"] as const;

export function navigationTabForNativeSlot(order: readonly NavigationTab[], slot: string) {
  const index = NATIVE_WORKSPACE_TAB_SLOTS.findIndex((candidate) => candidate === slot);
  return order[index] ?? null;
}
