import { useEffect, useRef } from "react";

import { useConnectionsReady, useWorkspaceConnectionState } from "../../../state/workspace";

import { WORKSPACE_TABS } from "./navigation-tab-order";
import { isFrameRootTab } from "../../../new-design/frame/frame-routes";
import { useWorkspaceTabControls } from "./WorkspaceTabsContext";
import { firstEnvironmentAdded, tabOpenedByRoute } from "./workspace-tabs-state";

/**
 * Selects the tab that holds a page a link opened: no tab press told the tab state about it. The
 * new design's lists are pages, so only its two root tabs can be selected.
 */
export function useTabOpenedByLink(routeName: string | undefined, newFrame: boolean) {
  const workspace = useWorkspaceTabControls();
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- follows the page a link opened, which the tab state cannot see
  useEffect(() => {
    if (!workspace) return;
    const selected = WORKSPACE_TABS.find((candidate) => workspace.isTabActive(candidate));
    const tab = selected && tabOpenedByRoute(routeName, selected);
    if (tab && (!newFrame || isFrameRootTab(tab))) workspace.dispatch({ type: "select", tab });
  }, [workspace, routeName, newFrame]);
}

/** Returns to Bots when the first environment connects, so the welcome screen hands over to it. */
export function useBotsOnFirstEnvironment(openBots: () => void) {
  const workspace = useWorkspaceTabControls();
  const ready = useConnectionsReady();
  const { hasConnections } = useWorkspaceConnectionState();
  const before = useRef<boolean | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reacts to the environment count going from none to one
  useEffect(() => {
    if (!ready) return;
    const added = firstEnvironmentAdded(before.current, hasConnections);
    before.current = hasConnections;
    if (!added) return;
    workspace?.dispatch({ type: "select", tab: "bots" });
    openBots();
  });
}
