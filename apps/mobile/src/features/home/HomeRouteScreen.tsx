import { useNavigation } from "@react-navigation/native";
import {
  enterThreadSelection,
  exitThreadSelection,
  IDLE_THREAD_SELECTION,
  type ThreadSelectionState,
} from "@yunoo/client-runtime/state/thread-selection";
import { useGT, useMessages } from "gt-react-native";
import { use, useState } from "react";
import { Platform } from "react-native";

import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { FrameColumn } from "../../new-design/frame/FrameColumn";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { DiscussionsHeader } from "../../new-design/frame/RootHeader";
import { useEnvironmentScope } from "../../state/environment-scope";
import { useThreadListOnScreen } from "../../state/threads";
import { useWorkspaceState } from "../../state/workspace";
import { BotsScreen } from "../bots/BotsScreen";
import { useBotsProjectFilter } from "../bots/useBotsProjectFilter";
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
import { buildHomeListFilterMenuItems } from "./home-list-filter-menu";
import { runWhenHomeCovered, useHomeRouteVisible } from "./home-route-visibility";
import { useThreadSearchHistory } from "./useThreadSearchHistory";
import { useOpenBotChat } from "../bots/bot-home";

export function HomeRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const newFrame = useNewFrame();
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const openBotChat = useOpenBotChat();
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
  const { environmentId } = useEnvironmentScope();
  const projectFilter = useBotsProjectFilter(environmentId);
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const [hasSelectableThreads, setHasSelectableThreads] = useState(false);
  // A new scope, project or search starts the selection over, as does covering the list.
  const selectionResetKey = `${environmentId ?? "all"}:${projectFilter.selectedKey ?? "all"}:${searchQuery.trim()}`;
  const [lastSelectionResetKey, setLastSelectionResetKey] = useState(selectionResetKey);
  const resetSelection = lastSelectionResetKey !== selectionResetKey;
  if (resetSelection) setLastSelectionResetKey(selectionResetKey);
  const effectiveSelection =
    (resetSelection || !visible) && selection.active ? exitThreadSelection() : selection;
  if (effectiveSelection !== selection) setSelection(effectiveSelection);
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

  const header = {
    onOpenEnvironments: () => openSettings(navigation, "SettingsEnvironments"),
    search: {
      value: searchQuery,
      onChangeText: setSearchQuery,
      placeholder: gt({ context: "search field placeholder" })`Search`,
      accessibilityLabel: gt`Search bots and threads`,
    },
    filter: {
      customized: projectFilter.selectedKey !== null,
      items: buildHomeListFilterMenuItems(
        {
          projects: projectFilter.choices,
          selectedProjectKey: projectFilter.selectedKey,
          onProjectChange: projectFilter.setProjectKey,
          ...(hasSelectableThreads && !effectiveSelection.active
            ? { onSelectThreads: () => setSelection(enterThreadSelection()) }
            : {}),
        },
        m,
      ),
    },
  };
  const list = (
    <BotsScreen
      visible={visible}
      searchQuery={searchQuery}
      projectFilter={projectFilter}
      selection={effectiveSelection}
      onSelectionChange={setSelection}
      onHasSelectableThreadsChange={setHasSelectableThreads}
      onOpenBot={openBotChat}
      onOpenThread={openThread}
    />
  );
  if (newFrame) {
    return (
      <>
        <DiscussionsHeader {...header} />
        <FrameColumn aboveBottomBar>{list}</FrameColumn>
      </>
    );
  }
  return (
    <>
      <WorkspaceListHeader accessibilityLabel={gt`Yunoo, Threads`} {...header} />
      {list}
    </>
  );
}
