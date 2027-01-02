import { useMessages } from "gt-react-native";
import { NAVIGATION_TAB_ORDER, navigationTabOf } from "./navigation-tab-order";
import { Toolbar } from "../../../components/ui/Toolbar";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { NAVIGATION_TAB_ICONS, WORKSPACE_TAB_LABELS } from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useSidebarWorkspaceTabs } from "./useSystemWorkspaceTabBar";

/** The tabs as toolbar buttons. A toolbar reads its direct children, so this is not a component. */
export function useWorkspaceTabToolbarButtons() {
  const m = useMessages();
  const workspace = useWorkspaceTabs()!;
  const selectTab = useSelectWorkspaceTab();
  const selected = navigationTabOf(workspace.state.selectedTab);
  const selectedTint = useControlTheme().colors["--color-primary"];
  return NAVIGATION_TAB_ORDER.map((tab) => (
    <Toolbar.Button
      key={tab}
      identifier={`workspace-tab-${tab}`}
      accessibilityLabel={m(WORKSPACE_TAB_LABELS[tab])}
      icon={NAVIGATION_TAB_ICONS[tab]}
      tintColor={selected === tab ? selectedTint : undefined}
      onPress={() => selectTab(tab)}
    />
  ));
}

export function WorkspaceSectionToolbar() {
  const sidebarTabs = useSidebarWorkspaceTabs();
  const tabButtons = useWorkspaceTabToolbarButtons();
  return sidebarTabs === "toolbar" ? <Toolbar placement="bottom">{tabButtons}</Toolbar> : null;
}
