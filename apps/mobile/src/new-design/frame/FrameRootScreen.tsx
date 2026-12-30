import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { Platform, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { HomeRouteScreen } from "../../features/home/HomeRouteScreen";
import { InboxScreen } from "../../features/inbox/InboxScreen";
import { useSoftKeyboardShowing } from "../../features/keyboard/useSoftKeyboardShowing";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
  WorkspaceTabsContext,
} from "../../features/layout/workspace/WorkspaceTabsContext";
import { useSelectWorkspaceTab } from "../../features/layout/workspace/useSelectWorkspaceTab";
import { WorkspaceTabPanes } from "../../features/layout/workspace/WorkspaceTabPanes";
import { openSettings } from "../../features/settings/settings-navigation";
import { useHardwareBack } from "../../lib/backHandler";
import { BottomBar } from "./BottomBar";
import { isFrameRootTab } from "./frame-routes";
import { FrameColumn } from "./FrameColumn";
import { RootHeader } from "./RootHeader";

const TABS = ["bots", "inbox"] as const;

function InboxPage() {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <>
      <RootHeader
        title={gt`Inbox`}
        onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
      />
      <FrameColumn aboveBottomBar>
        <InboxScreen />
      </FrameColumn>
    </>
  );
}

/** What the app opens on: the discussions or the Inbox, over the four icons at the bottom. */
export function FrameRootScreen() {
  const controls = useWorkspaceTabControls()!;
  const selectedTab = useWorkspaceTabsSelector((state) => state.selectedTab)!;
  const selected = isFrameRootTab(selectedTab) ? selectedTab : "bots";
  const selectTab = useSelectWorkspaceTab();
  const typing = useSoftKeyboardShowing();
  // Android resizes the window for the keyboard; iOS lays the list out under it.
  const keyboardHeight = useKeyboardState((keyboard) =>
    Platform.OS === "ios" ? keyboard.height : 0,
  );
  useHardwareBack(selected === "inbox", () => {
    selectTab("bots");
    return true;
  });
  const context = useMemo(
    () => ({ ...controls, bottomClearance: keyboardHeight + 16 }),
    [controls, keyboardHeight],
  );
  return (
    <WorkspaceTabsContext value={context}>
      <View className="flex-1 bg-nd-canvas">
        <WorkspaceTabPanes
          tabs={TABS}
          selected={selected}
          renderTab={(tab) => (tab === "bots" ? <HomeRouteScreen /> : <InboxPage />)}
        />
        {typing ? null : <BottomBar selected={selected} />}
      </View>
    </WorkspaceTabsContext>
  );
}
