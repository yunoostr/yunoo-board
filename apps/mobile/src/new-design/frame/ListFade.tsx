import { useId } from "react";
import { View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { ND } from "../metrics";
import { useFrameCanvas } from "./FrameSurface";

/** Fades rows into the background where they scroll away: under a header, or at a list's foot. */
export function ListFade(props: { readonly edge: "top" | "bottom" }) {
  const canvas = useFrameCanvas();
  const id = `fade-${useId().replace(/\W/g, "")}`;
  const height = ND.listFade[props.edge];
  const [from, to] = props.edge === "top" ? [1, 0] : [0, 1];
  return (
    <View
      pointerEvents="none"
      className="absolute inset-x-0 z-10"
      // Under a header it hangs below it, over the rows; at the foot of a list it is inside it.
      style={{ height, ...(props.edge === "top" ? { bottom: -height } : { bottom: 0 }) }}
    >
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={canvas} stopOpacity={from} />
            <Stop offset="1" stopColor={canvas} stopOpacity={to} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}
