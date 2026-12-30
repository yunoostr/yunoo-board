import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ND } from "../metrics";
import { NdFade } from "../NdFade";

/** What a page is for, under what scrolls: one button, or two side by side. */
export function PageFoot(props: { readonly note?: ReactNode; readonly children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="bg-nd-canvas"
      style={{
        paddingHorizontal: ND.bubbleGutter,
        paddingTop: 8,
        paddingBottom: Math.max(insets.bottom, 12),
        gap: 10,
      }}
    >
      <View
        pointerEvents="none"
        className="absolute inset-x-0"
        style={{ top: -ND.listFade.bottom, height: ND.listFade.bottom }}
      >
        <NdFade edge="bottom" />
      </View>
      {props.note}
      <View className="flex-row" style={{ gap: 10 }}>
        {props.children}
      </View>
    </View>
  );
}
