import { useWindowDimensions } from "react-native";

import { deriveLayout } from "../../lib/layout";
import { useDeviceType } from "../../native/native-layout-metrics";
import { useNewDesignEnabled } from "../useNewDesignEnabled";

/**
 * Whether this window opens on the new design's navigation, for what is drawn before the workspace
 * and its `useNewFrame()`: that has to be in the launch screen's color, or the opening flashes.
 */
export function useOpensOnNewFrame(): boolean {
  const { width, height } = useWindowDimensions();
  const phone = useDeviceType() === "phone";
  return useNewDesignEnabled() && phone && !deriveLayout({ width, height }).usesSplitView;
}
