import { useMemo } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import type { FrameColumnProps } from "./FrameColumn.types";
import { ListFade } from "./ListFade";

/** The room under a header drawn by the frame, with only the safe areas that are left in it. */
export function FrameColumn(props: FrameColumnProps) {
  const insets = useSafeAreaInsets();
  const bottom = props.aboveBottomBar ? 0 : insets.bottom;
  const left = useMemo(() => ({ ...insets, top: 0, bottom }), [insets, bottom]);
  return (
    <SafeAreaInsetsContext value={left}>
      <View className="flex-1 bg-nd-canvas">
        {props.children}
        {props.aboveBottomBar ? <ListFade edge="bottom" /> : null}
      </View>
    </SafeAreaInsetsContext>
  );
}
