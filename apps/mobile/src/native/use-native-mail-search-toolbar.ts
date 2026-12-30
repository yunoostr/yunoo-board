import { useInFramePage } from "../new-design/frame/new-frame-context";
import { useNativeLayoutMetrics } from "./native-layout-metrics";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "./native-glass";

export function useNativeMailSearchToolbar() {
  const metrics = useNativeLayoutMetrics();
  // The new design's header draws the search itself; sheets keep the system's.
  const inFramePage = useInFramePage();
  return (
    !inFramePage &&
    NATIVE_LIQUID_GLASS_SUPPORTED &&
    (metrics === null ||
      metrics.horizontalSizeClass === "compact" ||
      metrics.verticalBarEdge === "none")
  );
}
