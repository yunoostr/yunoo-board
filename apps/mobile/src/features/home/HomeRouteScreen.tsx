import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { use } from "react";

import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useThreadListOnScreen } from "../../state/threads";
import { useWorkspaceState } from "../../state/workspace";
import { BotsScreen } from "../bots/BotsScreen";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { openSettings } from "../settings/settings-navigation";
import { useHomeRouteVisible } from "./home-route-visibility";

export function HomeRouteScreen() {
  const gt = useGT();
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, startNewTask } = useAdaptiveWorkspaceLayout();
  const selectDetail = useSelectWorkspaceDetail();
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

  // No search field or filter menu: there is nothing to search until the threads without a bot return.
  return (
    <>
      <WorkspaceListHeader
        accessibilityLabel={gt`Yunoo, Threads`}
        onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
      />
      <BotsScreen
        visible={visible}
        onOpenThread={(params) => selectDetail({ name: "Thread", params })}
      />
    </>
  );
}
