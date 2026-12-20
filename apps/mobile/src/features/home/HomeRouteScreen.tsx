import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { use, useState } from "react";
import { Platform } from "react-native";

import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useThreadListOnScreen } from "../../state/threads";
import { useWorkspaceState } from "../../state/workspace";
import { BotsScreen } from "../bots/BotsScreen";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { openSettings } from "../settings/settings-navigation";
import { runWhenHomeCovered, useHomeRouteVisible } from "./home-route-visibility";
import { useThreadSearchHistory } from "./useThreadSearchHistory";

export function HomeRouteScreen() {
  const gt = useGT();
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const workspace = useWorkspaceTabControls();
  const botsTab = useWorkspaceTabsSelector((state) => state.tabs.bots);
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const searchQuery =
    Platform.OS === "android" ? primarySidebarSearchQuery : (botsTab?.query ?? localSearchQuery);
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android") setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: "bots" });
    else setLocalSearchQuery(query);
  };
  const { remember: rememberQuery } = useThreadSearchHistory(setSearchQuery);
  // Split layouts keep the query; only the stacked layout opens the thread over the list.
  // Android's search field keeps its own open state, which a cleared query would leave open.
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  const openThread = (params: ReactNavigation.RootParamList["Thread"]) => {
    rememberQuery(searchQuery);
    if (searchQuery !== "" && clearsSearchOnOpen && workspace)
      runWhenHomeCovered(() => workspace.cancelSearch("bots"));
    selectDetail({ name: "Thread", params });
  };
  // Stop rebuilding the streaming thread list while Thread covers Home.
  const visible = useHomeRouteVisible();
  useThreadListOnScreen(visible && (!layout.usesSplitView || Boolean(nativePrimaryColumn)));
  const { state: catalogState } = useWorkspaceState();
  const navigation = useNavigation();

  if (layout.usesSplitView && !nativePrimaryColumn) {
    return (
      <WorkspaceListEmptyDetail
        hasConnections={catalogState.hasConnections}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onStartNewTask={startNewTask}
      />
    );
  }

  return (
    <>
      <WorkspaceListHeader
        accessibilityLabel={gt`Yunoo, Threads`}
        onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          placeholder: gt({ context: "search field placeholder" })`Search`,
          accessibilityLabel: gt`Search bots and threads`,
        }}
      />
      <BotsScreen
        visible={visible}
        searchQuery={searchQuery}
        onOpenBot={(params) => navigation.navigate("Bot", params)}
        onOpenThread={openThread}
      />
    </>
  );
}
