import { useNavigation } from "@react-navigation/native";
import { useLayoutEffect, useRef } from "react";

import { WORKSPACE_TABS } from "../../features/layout/workspace/navigation-tab-order";
import { useWorkspaceTabControls } from "../../features/layout/workspace/WorkspaceTabsContext";
import { dispatchRootStackReset, rootStackState } from "../../lib/root-stack-reset";
import { convertFrame } from "./frame-routes";

/**
 * Keeps the open pages when the app changes navigation under them: the setting turned on or off,
 * or a foldable opened. Runs where the workspace's tabs are known.
 */
export function useFrameConversion(newFrame: boolean) {
  const navigation = useNavigation();
  const workspace = useWorkspaceTabControls();
  // Routes come from the current navigation until a conversion says otherwise.
  const shown = useRef(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- moves the root stack to the navigation this commit rendered, before it paints
  useLayoutEffect(() => {
    if (!workspace || shown.current === newFrame) return;
    const state = rootStackState(navigation);
    if (!state) return;
    shown.current = newFrame;
    const selected = WORKSPACE_TABS.find((tab) => workspace.isTabActive(tab)) ?? "bots";
    const next = convertFrame(state.routes, selected, newFrame);
    if (next.routes !== state.routes) {
      const routes = [...next.routes];
      dispatchRootStackReset(navigation, state, { ...state, routes, index: routes.length - 1 });
    }
    if (next.tab !== selected) workspace.dispatch({ type: "select", tab: next.tab });
  });
}
