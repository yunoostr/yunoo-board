import { useMessages } from "gt-react-native";
import {
  NAVIGATION_TAB_LABELS,
  NAVIGATION_TAB_ORDER,
  navigationTabOf,
} from "./navigation-tab-order";
import { requireNativeView } from "expo";
import { View, useWindowDimensions, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { useControlTheme } from "../../../components/ui/useControlTheme";
import { nativeSidebarColumnWidth } from "../../../lib/layout";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useFloatingWorkspaceTabs, useSidebarWorkspaceTabs } from "./useSystemWorkspaceTabBar";
import { newChatInHeader, useWorkspaceCompose } from "./useWorkspaceCompose";
import {
  INBOX_BADGE_COLOR,
  INBOX_BADGE_TEXT_COLOR,
  inboxBadgeLabel,
} from "../../inbox/inbox-badge";
import { useInboxBadgeCount } from "../../../state/inbox";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";

const NativeSidebarTabBar = requireNativeView<
  ViewProps & {
    tabs: readonly string[];
    tabTitles: Readonly<Record<string, string>>;
    badges: Readonly<Record<string, string>>;
    badgeColor: string;
    badgeTextColor: string;
    selectedTab: string;
    selectedColor: string;
    appearance: string;
    showsCompose: boolean;
    composeLabel: string;
    compact?: boolean;
    onSelectionChange: (event: NativeSyntheticEvent<{ tab: string }>) => void;
    onCompose: () => void;
  }
>("YunooNativeControls", "SidebarTabBar");

/**
 * The workspace tab bar wherever it's drawn. A sidebar column hosts it so it slides with the
 * column; over a page the window hosts it at the column's width, so both draw the same bar.
 */
export function WorkspaceTabDock(props: { readonly placement: "column" | "window" }) {
  const m = useMessages();
  const workspace = useWorkspaceTabs()!;
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const { width: windowWidth } = useWindowDimensions();
  const tabs = NAVIGATION_TAB_ORDER;
  const selectTab = useSelectWorkspaceTab();
  const { colors, colorScheme } = useControlTheme();
  const compose = useWorkspaceCompose();
  const inboxBadge = inboxBadgeLabel(useInboxBadgeCount());
  // Floating tabs carry compose beside them, and keep its room when it's gone so the tabs hold still.
  const compact = useFloatingWorkspaceTabs();
  // A split view keeps compose in its sidebar, beside the tabs, and never in the detail column.
  const sidebarTabs = useSidebarWorkspaceTabs();
  const sidebarPicker = sidebarTabs === "picker";
  const sidebarCompose = sidebarPicker || (deviceType === "pad" && layout.usesSplitView);
  const chatInHeader =
    compose !== null &&
    newChatInHeader({
      kind: compose.kind,
      deviceType,
      usesSplitView: layout.usesSplitView,
      sidebarTabs,
    });
  const onCompose = !chatInHeader && (compact || sidebarCompose) ? compose?.onPress : undefined;
  const width =
    props.placement === "column"
      ? undefined
      : deviceType === "pad" && compact
        ? Math.min(280, windowWidth)
        : layout.usesSplitView
          ? nativeSidebarColumnWidth(layout)
          : windowWidth;
  // UIKit loses accessible names when updating nil-titled items in place.
  const tabBarKey = tabs.join(":");
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        bottom: 0,
        height: 128,
        ...(width === undefined ? { right: 0 } : { width }),
      }}
    >
      <NativeSidebarTabBar
        key={tabBarKey}
        tabs={tabs}
        tabTitles={Object.fromEntries(tabs.map((tab) => [tab, m(NAVIGATION_TAB_LABELS[tab])]))}
        badges={inboxBadge === null ? {} : { inbox: inboxBadge }}
        badgeColor={INBOX_BADGE_COLOR}
        badgeTextColor={INBOX_BADGE_TEXT_COLOR}
        selectedTab={workspace.settingsOpen ? "more" : navigationTabOf(workspace.state.selectedTab)}
        selectedColor={colors["--color-primary"]}
        appearance={colorScheme}
        showsCompose={onCompose !== undefined}
        composeLabel={compose?.label ?? ""}
        compact={compact}
        onCompose={() => onCompose?.()}
        onSelectionChange={({ nativeEvent }) => {
          const tab = tabs.find((candidate) => candidate === nativeEvent.tab);
          if (tab) selectTab(tab);
        }}
        // Keep the host stable while UIKit updates the bars' intrinsic size and safe area together.
        style={{
          position: "absolute",
          bottom: 0,
          left: compact ? 8 : 0,
          maxWidth: layout.variant === "medium" && !sidebarCompose ? 280 : undefined,
          right: compact ? 12 + (onCompose ? 0 : 64) : sidebarCompose && !onCompose ? 74 : 0,
          height: 128,
        }}
      />
    </View>
  );
}
