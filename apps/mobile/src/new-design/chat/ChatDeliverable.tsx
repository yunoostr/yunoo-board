import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { cn } from "../../lib/cn";
import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { NdIcon } from "../NdIcon";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import { CHAT } from "./chatMetrics";

/** A pull request or a file a bot hands over: a bubble of its own, under what it says. */
export function ChatDeliverable(props: {
  readonly icon: AppSymbolName;
  /** An `accent-…` class. */
  readonly iconClassName?: string | undefined;
  readonly name: string;
  readonly text: string | null;
  /** One line, whatever it says, so an answer that comes late moves nothing. */
  readonly detail: string;
  /** What a screen reader says, all of it. */
  readonly label: string;
  readonly onPress: () => void;
  readonly trailing?: ReactNode;
  /** The link to show instead, at the height the bubble already had. */
  readonly link: ReactNode;
}) {
  const { link } = props;
  return (
    <View
      className="bg-nd-bubble"
      style={{ width: `${CHAT.bubbleShare * 100}%`, borderRadius: CHAT.radius }}
    >
      <View
        className={cn("flex-row items-center", link !== null && "opacity-0")}
        pointerEvents={link === null ? "auto" : "none"}
        accessibilityElementsHidden={link !== null}
        importantForAccessibility={link === null ? "auto" : "no-hide-descendants"}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.label}
          onPress={props.onPress}
          className="min-w-0 flex-1 flex-row items-center gap-[13px] active:opacity-55"
          style={{
            paddingLeft: CHAT.padding.horizontal,
            paddingRight: props.trailing ? 0 : CHAT.padding.horizontal,
            paddingTop: CHAT.padding.top - 1,
            paddingBottom: CHAT.padding.bottom - 1,
          }}
        >
          <NdIcon name={props.icon} tintColorClassName={props.iconClassName ?? "accent-nd-muted"} />
          <View className="min-w-0 flex-1">
            <NdText numberOfLines={1} weight="medium">
              {props.name}
            </NdText>
            {props.text === null ? null : <NdText size="secondary">{props.text}</NdText>}
            <NdText numberOfLines={1} size="secondary" className="text-nd-muted">
              {props.detail}
            </NdText>
          </View>
          {props.trailing ? null : (
            <NdIcon name="chevron.right" size={ND.smallIcon} tintColorClassName="accent-nd-faint" />
          )}
        </Pressable>
        {props.trailing}
      </View>
      {link === null ? null : (
        <View
          className="absolute inset-0 justify-center"
          style={{ paddingHorizontal: CHAT.padding.horizontal }}
        >
          {link}
        </View>
      )}
    </View>
  );
}
