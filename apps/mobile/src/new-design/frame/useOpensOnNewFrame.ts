import { useWindowDimensions } from "react-native";

import { deriveLayout } from "../../lib/layout";
import { useDeviceType } from "../../native/native-layout-metrics";

/**
 * Whether this window opens on the phone's navigation, for what is drawn before the workspace
 * and its `useNewFrame()`: that has to be in the launch screen's color, or the opening flashes.
 */
export function useOpensOnNewFrame(): boolean {
  const { width, height } = useWindowDimensions();
  const phone = useDeviceType() === "phone";
  return phone && !deriveLayout({ width, height }).usesSplitView;
}
