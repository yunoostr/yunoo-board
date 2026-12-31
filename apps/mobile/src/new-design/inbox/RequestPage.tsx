import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { ND } from "../metrics";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { InboxFace } from "./InboxFace";
import type { InboxEntry } from "./useInboxEntries";

interface Way {
  readonly label: string;
  readonly onPress: () => void;
}

/** A request without a conversation to show it in: who asks and what, the whole text, then the answers at the foot. */
export function RequestPage(props: {
  readonly entry: InboxEntry;
  readonly decided: boolean;
  readonly question: string;
  /** Who wrote the question, or when it was asked. */
  readonly note?: ReactNode;
  /** The pages it leads to. */
  readonly ways?: ReadonlyArray<Way>;
  readonly text?: ReactNode;
  /** After the text, so that nobody answers without going past it. */
  readonly answers?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      showsVerticalScrollIndicator={false}
      // With the reason's keyboard up, a tap on a choice answers; it does not only put it away.
      keyboardShouldPersistTaps="handled"
      className="flex-1 bg-nd-canvas"
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: 8,
        paddingBottom: Math.max(insets.bottom, 12),
      }}
    >
      <View
        className="flex-row"
        style={{ gap: ND.rowGap, paddingHorizontal: ND.gutter, paddingBottom: 16 }}
      >
        <InboxFace entry={props.entry} decided={props.decided} size={ND.headerFace} />
        <View className="min-w-0 flex-1 justify-center" style={{ minHeight: ND.headerFace }}>
          <NdText accessibilityRole="header" weight="semibold">
            {props.question}
          </NdText>
          {props.note === undefined ? null : (
            <NdText size="secondary" className="text-nd-muted">
              {props.note}
            </NdText>
          )}
        </View>
      </View>
      {props.text === undefined ? null : (
        <View className="gap-4" style={{ paddingHorizontal: ND.gutter, paddingBottom: 12 }}>
          {props.text}
        </View>
      )}
      {(props.ways ?? []).map(({ label, onPress }) => (
        <NdRow key={label} title={label} chevron onPress={onPress} />
      ))}
      <View className="flex-1 gap-3" style={{ paddingHorizontal: ND.bubbleGutter, paddingTop: 16 }}>
        {props.answers}
      </View>
    </ScreenScrollView>
  );
}
