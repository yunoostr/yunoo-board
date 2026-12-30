import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useMemo, type ReactNode } from "react";
import { Keyboard, Platform, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarProps } from "../../components/ui/AppBar.types";
import { appBarMenuItemsFromActions } from "../../components/ui/menuActionItems";
import { IssuesScreen, type IssueListView } from "../../features/issues/IssuesScreen";
import { useHardwareKeyboardCommand } from "../../features/keyboard/hardwareKeyboardCommands";
import {
  useSavedViewsMenu,
  type SavedViewsMenuProps,
} from "../../features/layout/workspace/SavedViewsMenu";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
  WorkspaceTabsContext,
} from "../../features/layout/workspace/WorkspaceTabsContext";
import type { PullRequestFilterMenu } from "../../features/pull-requests/PullRequestListFilters";
import {
  PullRequestsScreen,
  type PullRequestListView,
} from "../../features/pull-requests/PullRequestsScreen";
import { useHardwareBack } from "../../lib/backHandler";
import { IssuesPageList } from "../lists/IssuesPage";
import { PullRequestsPageList } from "../lists/PullRequestsPage";

type ListTab = "issues" | "pullRequests";

function ListPage<Scope extends object>(props: {
  readonly tab: ListTab;
  readonly filters: PullRequestFilterMenu | null;
  readonly savedViews: SavedViewsMenuProps<Scope>;
  readonly actions?: AppBarProps["actions"];
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { tab, filters } = props;
  const views = useSavedViewsMenu(props.savedViews);
  const { dispatch, cancelSearch, getScrollOffset } = useWorkspaceTabControls()!;
  const { query, searchMode } = useWorkspaceTabsSelector((state) => state.tabs[tab])!;
  const searching = searchMode !== "resting";
  const openSearch = () => {
    // Where the list was, to put it back there once the search closes.
    dispatch({ type: "scroll", tab, offset: getScrollOffset(tab) });
    dispatch({ type: "search", tab });
    return true;
  };
  const closeSearch = () => {
    Keyboard.dismiss();
    cancelSearch(tab);
  };
  const changeQuery = (text: string) => {
    // iOS keeps the field's open state to itself, so its text is what starts and ends a search.
    if (Platform.OS === "ios" && text === "") {
      cancelSearch(tab);
      return;
    }
    if (!searching) openSearch();
    dispatch({ type: "query", tab, query: text });
  };
  useHardwareKeyboardCommand("focusSearch", openSearch, Platform.OS === "android");
  useHardwareBack(searching, () => {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    else closeSearch();
    return true;
  });
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={
          tab === "issues"
            ? gt({ context: "screen title, list of issues" })`Issues`
            : gt`Pull requests`
        }
        onBack={() => navigation.goBack()}
        search={{
          value: query,
          onChangeText: changeQuery,
          placeholder: tab === "issues" ? gt`Search issues` : gt`Search pull requests`,
          active: searching,
          onOpen: openSearch,
          onClose: closeSearch,
        }}
        actions={props.actions}
        menus={[
          {
            title: gt`Filter and sort`,
            icon: filters?.customized
              ? "line.3.horizontal.decrease.circle.fill"
              : "line.3.horizontal.decrease.circle",
            items: [
              {
                id: "views",
                title: views.label,
                items: appBarMenuItemsFromActions(views.actions, views.onSelect),
              },
              ...(filters ? appBarMenuItemsFromActions(filters.actions, filters.onSelect) : []),
            ],
          },
        ]}
      />
      {props.children}
    </View>
  );
}

/** Its own list is the selected tab here, whatever the root shows under the page. */
function useListControls(tab: ListTab) {
  const controls = useWorkspaceTabControls()!;
  const insets = useSafeAreaInsets();
  // Android resizes the window for the keyboard; iOS lays the list out under it.
  const keyboardHeight = useKeyboardState((keyboard) =>
    Platform.OS === "ios" ? keyboard.height : 0,
  );
  const bottomClearance = Math.max(insets.bottom, keyboardHeight) + 16;
  return useMemo(
    () => ({
      ...controls,
      isTabActive: (candidate: Parameters<typeof controls.isTabActive>[0]) => candidate === tab,
      bottomClearance,
    }),
    [controls, tab, bottomClearance],
  );
}

function IssuesPage({ view }: { readonly view: IssueListView }) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <ListPage
      tab="issues"
      filters={view.filters}
      savedViews={view.savedViews}
      actions={[
        {
          accessibilityLabel: gt`New issue`,
          icon: "plus",
          onPress: () => navigation.navigate("NewIssue"),
        },
      ]}
    >
      <IssuesPageList view={view} />
    </ListPage>
  );
}

function PullRequestsPage({ view }: { readonly view: PullRequestListView }) {
  return (
    <ListPage tab="pullRequests" filters={view.filters} savedViews={view.savedViews}>
      <PullRequestsPageList view={view} />
    </ListPage>
  );
}

/** The issues as a page over the root, rather than a tab. */
export function ListIssuesScreen() {
  return (
    <WorkspaceTabsContext value={useListControls("issues")}>
      <IssuesScreen Page={IssuesPage} />
    </WorkspaceTabsContext>
  );
}

/** The pull requests as a page over the root, rather than a tab. */
export function ListPullRequestsScreen() {
  return (
    <WorkspaceTabsContext value={useListControls("pullRequests")}>
      <PullRequestsScreen Page={PullRequestsPage} />
    </WorkspaceTabsContext>
  );
}
