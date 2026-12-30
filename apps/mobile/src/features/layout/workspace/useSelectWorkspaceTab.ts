import { Keyboard } from "react-native";

import { isFrameRootTab } from "../../../new-design/frame/frame-routes";
import { useNewFrame } from "../../../new-design/frame/new-frame-context";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useWorkspaceTabControls } from "./WorkspaceTabsContext";
import type { WorkspaceTab } from "./workspace-tabs-state";

/** Opens a workspace tab, Settings included, from a tab bar, rail, toolbar or command. */
export function useSelectWorkspaceTab() {
  const dispatch = useWorkspaceTabControls()?.dispatch;
  const { openWorkspaceTab } = useAdaptiveWorkspaceLayout();
  const newFrame = useNewFrame();
  return (tab: WorkspaceTab | "settings") => {
    Keyboard.dismiss();
    openWorkspaceTab(tab);
    // Every other list is a page of its own in the new design, over the tab it opened from.
    if (tab === "settings" || (newFrame && !isFrameRootTab(tab))) return;
    dispatch?.({ type: "select", tab });
  };
}
