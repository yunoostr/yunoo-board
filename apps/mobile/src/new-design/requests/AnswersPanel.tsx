import type { ReactNode } from "react";
import { View } from "react-native";

import { ND } from "../metrics";
import { NdFade } from "../NdFade";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";

/** On the page's own color, which the conversation fades into, just over the message field. */
export function AnswersPanel(props: { readonly bottom?: number; readonly children: ReactNode }) {
  return (
    <View>
      <View pointerEvents="none" style={{ height: ND.chatFade.bottom }}>
        <NdFade edge="bottom" over="chat" />
      </View>
      <View
        className="gap-2 bg-nd-canvas"
        // The message field fades what is over it: the answers stay clear of that.
        style={{ paddingTop: 4, paddingBottom: props.bottom ?? ND.chatFade.bottom }}
      >
        {props.children}
      </View>
    </View>
  );
}

/** In place of the answers, once there is nothing left to answer. */
export function SettledPanel(props: { readonly children: string; readonly about?: string }) {
  return (
    <AnswersPanel>
      <View
        accessible
        accessibilityLiveRegion="polite"
        className="flex-row items-center gap-3"
        style={{ paddingHorizontal: ND.bubbleGutter + 8 }}
      >
        <NdIcon name="checkmark" size={20} tintColorClassName="accent-nd-muted" />
        <View className="min-w-0 flex-1">
          <NdText size="secondary" className="text-nd-muted">
            {props.children}
          </NdText>
          {props.about === undefined ? null : (
            <NdText size="caption" className="text-nd-faint" numberOfLines={2}>
              {props.about}
            </NdText>
          )}
        </View>
      </View>
    </AnswersPanel>
  );
}
