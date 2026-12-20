import { useGT } from "gt-react-native";

import { isDuoDevice } from "../../../lib/device-type";
import type { DeviceType } from "../../../lib/device-type";

import { startNewChat } from "../../bots/start-new-chat";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabControls, useWorkspaceTabsSelector } from "./WorkspaceTabsContext";

/** What the workspace's compose button does: on the Bots tab it opens the "New chat" sheet. */
export function useWorkspaceCompose() {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const selectedTab = useWorkspaceTabsSelector((state) => state.selectedTab);
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  if (!workspace) return null;
  if (selectedTab === "bots" && !workspace.settingsOpen) {
    return { kind: "chat", label: gt`New chat`, icon: "plus", onPress: startNewChat } as const;
  }
  return {
    kind: "thread",
    label: gt`New chat`,
    icon: "square.and.pencil",
    onPress: startNewTask,
  } as const;
}

/**
 * Where the "+" of the Bots tab sits: the header's trailing edge on a phone, even when the floating
 * tab bar also carries a compose button for the other tabs. Other layouts keep their own compose.
 */
export function newChatInHeader(input: {
  readonly kind: "chat" | "thread";
  readonly deviceType: DeviceType;
  readonly usesSplitView: boolean;
  readonly sidebarTabs: "picker" | "toolbar" | null;
}) {
  return (
    input.kind === "chat" &&
    !isDuoDevice(input.deviceType) &&
    !(input.deviceType === "pad" && input.usesSplitView) &&
    input.sidebarTabs !== "picker"
  );
}
