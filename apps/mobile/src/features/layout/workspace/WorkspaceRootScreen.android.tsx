import { useGT, useMessages } from "gt-react-native";
import { AndroidHomeFabLayout } from "../../home/AndroidHomeFab";
import { useAndroidFloatingTabs } from "../../settings/appearance/AppearancePreferencesProvider";
import { NAVIGATION_TAB_LABELS, WORKSPACE_TABS, navigationTabOf } from "./navigation-tab-order";
import { InboxScreen } from "../../inbox/InboxScreen";
import { MoreList } from "../../more/MoreList";
import { SettingsScreen } from "../../settings/components/SettingsScreen";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { useMemo, type ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { AppBar } from "../../../components/ui/AppBar";
import { WorkspaceEmptyDetail } from "../WorkspaceEmptyDetail";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { ListSearchToolbar } from "./ListSearchToolbar.android";
import { IssuesScreen } from "../../issues/IssuesScreen";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { WorkspaceSettledContentWidthContext } from "../workspace-content-width";
import { AndroidWorkspaceNavigation, FloatingWorkspaceTabs } from "./AndroidWorkspaceNavigation";
import { FLOATING_TABS } from "./floating-workspace-tabs";
import {
  WorkspaceTabsContext,
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "./WorkspaceTabsContext";
import { WorkspaceTabPanes } from "./WorkspaceTabPanes";
import { WorkspaceAppBarScope } from "../../../components/ui/WorkspaceAppBar.android";
import { usePaneRole } from "../../../components/ui/Pane";
import { AndroidWorkspaceSidebar } from "./AndroidWorkspaceSidebar.android";
import { workspaceUsesColumns, type WorkspaceTab } from "./workspace-tabs-state";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useHardwareBack } from "../../../lib/backHandler";
import { startNewChat } from "../../bots/start-new-chat";

const TABS: readonly WorkspaceTab[] = WORKSPACE_TABS;

export function WorkspaceRootScreen() {
  return usePaneRole() === "sidebar" ? <AndroidWorkspaceSidebar /> : <WorkspaceRoot />;
}

function WorkspaceRoot() {
  const gt = useGT();
  const m = useMessages();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const { layout, startNewTask, workspacePageWidth } = useAdaptiveWorkspaceLayout();
  const controls = useWorkspaceTabControls()!;
  const tab = useWorkspaceTabsSelector((state) => state.selectedTab)!;
  const searchResting = useWorkspaceTabsSelector(
    (state) => state.tabs[state.selectedTab].searchMode === "resting",
  );
  const insets = useSafeAreaInsets();
  const { fabClearance, fabSize } = useAndroidControlSizing();
  const paneInsets = useMemo(
    () => (layout.usesSplitView || floatingTabsEnabled ? insets : { ...insets, bottom: 0 }),
    [layout.usesSplitView, floatingTabsEnabled, insets],
  );
  // Keep context references stable across tab switches so hidden panes do not re-render.
  const paneContext = useMemo(() => {
    const bottomClearance = layout.usesSplitView
      ? controls.bottomClearance
      : floatingTabsEnabled
        ? insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize
        : fabClearance + 16;
    return { ...controls, bottomClearance };
  }, [controls, layout.usesSplitView, floatingTabsEnabled, insets.bottom, fabClearance, fabSize]);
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
    ) : tab === "workflows" ? (
      <WorkspacePageFrame width={workspacePageWidth ?? null}>
        <WorkspaceExtraTab />
      </WorkspacePageFrame>
    ) : layout.usesSplitView ? (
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
    ) : tab === "issues" ? (
      <IssuesScreen
        renderFrame={(filters, list) => (
          <>
            <ListSearchToolbar tab="issues" filters={filters} />
            <ScreenContent>{list}</ScreenContent>
          </>
        )}
      />
    ) : (
      <PullRequestsScreen
        renderFrame={(filters, list) => (
          <>
            <ListSearchToolbar tab="pullRequests" filters={filters} />
            <ScreenContent>{list}</ScreenContent>
          </>
        )}
      />
    );

  return (
    <WorkspaceTabsContext value={paneContext}>
      <View className={layout.usesSplitView ? "flex-1 bg-screen" : "flex-1 bg-header"}>
        {!layout.usesSplitView ? (
          <NativeStackScreenOptions options={{ headerShown: false }} />
        ) : null}
        <WorkspaceAppBarScope enabled={!layout.usesSplitView}>
          <SafeAreaInsetsContext value={paneInsets}>
            <WorkspaceTabPanes
              tabs={TABS}
              selected={tab}
              renderTab={(tab) => (
                <WorkspaceTabsContext value={paneContext}>
                  <AndroidHomeFabLayout
                    disabled={layout.usesSplitView}
                    reserveSafeAreaBottom={!workspaceUsesColumns(tab)}
                    onStartNewTask={tab === "bots" ? startNewChat : startNewTask}
                    {...(tab === "bots" ? { label: gt`New chat` } : {})}
                  >
                    {renderPane(tab)}
                  </AndroidHomeFabLayout>
                </WorkspaceTabsContext>
              )}
            />
          </SafeAreaInsetsContext>
        </WorkspaceAppBarScope>
        {layout.usesSplitView ? null : floatingTabsEnabled ? (
          <FloatingWorkspaceTabs fillWidth />
        ) : (
          <AndroidWorkspaceNavigation />
        )}
      </View>
    </WorkspaceTabsContext>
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
