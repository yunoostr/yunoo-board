import { useGT, useMessages } from "gt-react-native";
import { NAVIGATION_TAB_LABELS, WORKSPACE_TABS, navigationTabOf } from "./navigation-tab-order";
import { InboxScreen } from "../../inbox/InboxScreen";
import { MoreList } from "../../more/MoreList";
import { SettingsScreen } from "../../settings/components/SettingsScreen";
import type { ReactNode } from "react";
import { View } from "react-native";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { AppBar } from "../../../components/ui/AppBar";
import { WorkspaceEmptyDetail } from "../WorkspaceEmptyDetail";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { WorkspaceSettledContentWidthContext } from "../workspace-content-width";
import { useWorkspaceTabsSelector } from "./WorkspaceTabsContext";
import { WorkspaceTabPanes } from "./WorkspaceTabPanes";
import { usePaneRole } from "../../../components/ui/Pane";
import { AndroidWorkspaceSidebar } from "./AndroidWorkspaceSidebar.android";
import type { WorkspaceTab } from "./workspace-tabs-state";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useHardwareBack } from "../../../lib/backHandler";

const TABS: readonly WorkspaceTab[] = WORKSPACE_TABS;

export function WorkspaceRootScreen() {
  return usePaneRole() === "sidebar" ? <AndroidWorkspaceSidebar /> : <WorkspaceRoot />;
}

/** The Home route in the content column, beside the list. */
function WorkspaceRoot() {
  const gt = useGT();
  const m = useMessages();
  const { workspacePageWidth } = useAdaptiveWorkspaceLayout();
  const tab = useWorkspaceTabsSelector((state) => state.selectedTab)!;
  const searchResting = useWorkspaceTabsSelector(
    (state) => state.tabs[state.selectedTab].searchMode === "resting",
  );
  const selectTab = useSelectWorkspaceTab();
  // Tabs are panes of Home, not routes, so Back has nothing to pop and would leave the app.
  // It goes from a page More opened back to More, and from any other tab to Bots. An open search
  // keeps Back for itself.
  useHardwareBack(tab !== "bots" && searchResting === true, () => {
    selectTab(navigationTabOf(tab) === "more" && tab !== "more" ? "more" : "bots");
    return true;
  });

  const renderPane = (tab: WorkspaceTab) =>
    tab === "bots" ? (
      <HomeRouteScreen />
    ) : tab === "inbox" ? (
      <WorkspacePageFrame width={workspacePageWidth ?? null}>
        <SettingsScreen title="" workspaceRoot>
          <InboxScreen />
        </SettingsScreen>
      </WorkspacePageFrame>
    ) : tab === "more" ? (
      <WorkspacePageFrame width={workspacePageWidth ?? null}>
        <SettingsScreen title={m(NAVIGATION_TAB_LABELS.more)} workspaceRoot>
          <MoreList />
        </SettingsScreen>
      </WorkspacePageFrame>
    ) : (
      <>
        <NativeStackScreenOptions options={{ headerShown: false }} />
        <AppBar
          embedded
          title={
            tab === "issues"
              ? gt({ context: "screen title, list of issues" })`Issues`
              : gt`Pull requests`
          }
        />
        <WorkspaceEmptyDetail tab={tab} />
      </>
    );

  return (
    <View className="flex-1 bg-screen">
      <WorkspaceTabPanes tabs={TABS} selected={tab} renderTab={renderPane} />
    </View>
  );
}

// Hidden, the page sits in the narrower pane beside the list; laying it out at the width it opens
// at keeps measured bars and breakpoints from catching up a frame after it appears.
function WorkspacePageFrame(props: {
  readonly width: number | null;
  readonly children: ReactNode;
}) {
  if (props.width === null) return props.children;
  return (
    <WorkspaceSettledContentWidthContext value={props.width}>
      <View style={{ flex: 1, width: props.width }}>{props.children}</View>
    </WorkspaceSettledContentWidthContext>
  );
}
