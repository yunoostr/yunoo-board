import { Pressable, useWindowDimensions, View } from "react-native";

import { FrameHeaderItems } from "../frame/FrameHeaderItems";
import type { FrameHeaderItem } from "../frame/header-items";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";

const FIELD_MAX_SCALE = 1.4;

/** How far the list is scrolled to hide the search above it: the same number in both places. */
export function useSearchRowHeight(): number {
  const { fontScale } = useWindowDimensions();
  return Math.round(ND.field * Math.min(Math.max(fontScale, 1), FIELD_MAX_SCALE)) + 8;
}

/**
 * Above the first discussion, out of sight until the list is pulled down. Touching it opens the
 * search in the header, where its results leave it.
 */
export function SearchRow(props: {
  readonly height: number;
  readonly label: string;
  readonly placeholder: string;
  /** While a search is open the header has the field: the room stays, so the list does not move. */
  readonly hidden: boolean;
  readonly items: ReadonlyArray<FrameHeaderItem>;
  readonly onPress: () => void;
}) {
  return (
    <View style={{ height: props.height }}>
      {props.hidden ? null : (
        <View
          className="flex-1 flex-row items-center"
          style={{
            paddingLeft: ND.bubbleGutter,
            paddingRight: props.items.length === 0 ? ND.bubbleGutter : 8,
            paddingBottom: 8,
          }}
        >
          <Pressable
            accessibilityRole="search"
            accessibilityLabel={props.label}
            onPress={props.onPress}
            className="h-full min-w-0 flex-1 flex-row items-center rounded-full bg-nd-bubble active:opacity-55"
            style={{ gap: 10, paddingHorizontal: 16 }}
          >
            <NdIcon name="magnifyingglass" size={20} tintColorClassName="accent-nd-muted" />
            <NdText
              className="min-w-0 flex-1 text-nd-muted"
              maxFontSizeMultiplier={FIELD_MAX_SCALE}
              numberOfLines={1}
            >
              {props.placeholder}
            </NdText>
          </Pressable>
          <FrameHeaderItems items={props.items} />
        </View>
      )}
    </View>
  );
}
