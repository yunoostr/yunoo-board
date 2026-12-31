import { use, useCallback, useState, type ComponentProps } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { ScrollComposeButton } from "../../components/ScrollComposeButton.android";
import type { AndroidHomeFabLayout as SharedAndroidHomeFabLayout } from "./AndroidHomeFab.shared";
import { useWorkspaceState } from "../../state/workspace";
import { FabSuppressionContext } from "./fab-suppression";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import {
  WorkspaceTabsContext,
  useWorkspaceTabControls,
} from "../layout/workspace/WorkspaceTabsContext";
import {
  FLOATING_TABS,
  floatingTabsBarWidth,
  floatingTabsComposePosition,
  floatingTabsMetrics,
} from "../layout/workspace/floating-workspace-tabs";
import { NAVIGATION_TAB_ORDER } from "../layout/workspace/navigation-tab-order";
import { useSoftKeyboardShowing } from "../keyboard/useSoftKeyboardShowing";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";

/**
 * The compose button beside the floating tabs, over the list or the page of a window with columns.
 * Without floating tabs the rail has the button instead.
 */
export function AndroidHomeFabLayout(props: ComponentProps<typeof SharedAndroidHomeFabLayout>) {
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const insets = useSafeAreaInsets();
  const [layoutWidth, setLayoutWidth] = useState<number | null>(null);
  const { state } = useWorkspaceState();
  const { scale, fabSize } = useAndroidControlSizing();
  const floatingWidth = props.paneWidth ?? layoutWidth;
  const barWidth =
    floatingWidth === null ? undefined : floatingTabsBarWidth(floatingWidth, insets.left);
  const size = floatingTabsMetrics(NAVIGATION_TAB_ORDER.length, scale, fabSize, barWidth).height;
  const workspace = useWorkspaceTabControls();
  const keyboardVisible = useSoftKeyboardShowing();
  const parentAcquireSuppression = use(FabSuppressionContext);
  const [suppressedCount, setSuppressedCount] = useState(0);
  const acquireSuppression = useCallback(() => {
    let released = false;
    setSuppressedCount((count) => count + 1);
    return () => {
      if (released) return;
      released = true;
      setSuppressedCount((count) => Math.max(0, count - 1));
    };
  }, []);
  const suppressionContext = props.disabled ? parentAcquireSuppression : acquireSuppression;

  const active = floatingTabsEnabled && !props.disabled;
  const showFab =
    active &&
    suppressedCount === 0 &&
    state.hasConnections &&
    !keyboardVisible &&
    floatingWidth !== null;
  // The room of the whole row, button included, kept while the button is hidden.
  const bottomClearance = insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + size;
  const context = active && workspace ? { ...workspace, bottomClearance } : workspace;
  const contentInsets =
    active && props.reserveSafeAreaBottom ? { ...insets, bottom: bottomClearance } : insets;

  return (
    <View className="flex-1" onLayout={(event) => setLayoutWidth(event.nativeEvent.layout.width)}>
      <WorkspaceTabsContext value={context}>
        <FabSuppressionContext value={suppressionContext}>
          <SafeAreaInsetsContext value={contentInsets}>{props.children}</SafeAreaInsetsContext>
        </FabSuppressionContext>
      </WorkspaceTabsContext>
      {showFab ? (
        <ScrollComposeButton
          size={size}
          onPress={props.onStartNewTask}
          {...(props.label === undefined ? {} : { label: props.label })}
          className="absolute"
          style={floatingTabsComposePosition(insets.bottom, size, props.paneWidth)}
        />
      ) : null}
    </View>
  );
}
