import { useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { ND } from "./metrics";

/**
 * Fades what scrolls into the background, at one edge of it. Under a header it hangs over the
 * content below; at the foot it covers the end of the box it is in. It is the design's only fade.
 */
export function NdFade(props: {
  readonly edge: "top" | "bottom";
  readonly over?: "list" | "chat";
  /** The background it fades to, as a class. */
  readonly surface?: "bg-nd-canvas" | "bg-nd-sheet";
}) {
  const { edge, over = "list", surface = "bg-nd-canvas" } = props;
  const color = StyleSheet.flatten(useResolveClassNames(surface))?.backgroundColor;
  const id = `${useId()}-fade`;
  const height = (over === "chat" ? ND.chatFade : ND.listFade)[edge];
  return (
    <View
      pointerEvents="none"
      className="absolute inset-x-0"
      style={{ height, bottom: edge === "top" ? -height : 0 }}
    >
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity={edge === "top" ? 1 : 0} />
            <Stop offset="1" stopColor={color} stopOpacity={edge === "top" ? 0 : 1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}
