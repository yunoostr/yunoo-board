import type { ReactNode } from "react";
import { View } from "react-native";

import { ND } from "../metrics";
import { NdText } from "../NdText";

/** What a bot asks to do, whole, at the end of the conversation. As wide as the page. */
export function RequestBubble(props: {
  readonly title: string;
  readonly logo?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <View
      className="bg-nd-bubble"
      style={{
        borderRadius: ND.bubbleRadius,
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 16,
        gap: 14,
      }}
    >
      <View className="flex-row items-center gap-2.5">
        {props.logo}
        <NdText accessibilityRole="header" weight="semibold" className="min-w-0 flex-1 text-[19px]">
          {props.title}
        </NdText>
      </View>
      {props.children}
    </View>
  );
}

/** One thing to know before answering: its name in small, then what it is. */
export function RequestFact(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <View className="gap-0.5">
      <NdText size="secondary" className="text-nd-muted">
        {props.label}
      </NdText>
      {typeof props.children === "string" ? <NdText>{props.children}</NdText> : props.children}
    </View>
  );
}

/** Something wrong to look at. */
export function RequestWarning(props: { readonly children: string }) {
  return (
    <NdText size="secondary" className="text-nd-negative">
      {props.children}
    </NdText>
  );
}
