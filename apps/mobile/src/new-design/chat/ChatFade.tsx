import { View } from "react-native";

import { ND } from "../metrics";
import { NdFade } from "../NdFade";

/** The page's own color behind the header: the conversation fades into it, with no line. */
export function ChatHeaderFade(props: { readonly height: number }) {
  return (
    <View
      pointerEvents="none"
      className="absolute inset-x-0 top-0 bg-nd-canvas"
      style={{ height: props.height }}
    >
      <NdFade edge="top" over="chat" />
    </View>
  );
}

/** Over the message field, outside its own height: what scrolls behind it fades first. */
export function ChatFieldFade() {
  const height = ND.chatFade.bottom;
  return (
    <View pointerEvents="none" className="absolute inset-x-0" style={{ top: -height, height }}>
      <NdFade edge="bottom" over="chat" />
    </View>
  );
}
