import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AppSymbolName } from "../components/ui/AppSymbol.android";
import { ND } from "./metrics";
import { NdFade } from "./NdFade";
import { NdIcon } from "./NdIcon";
import { NdText } from "./NdText";
import { useLargeText } from "./useLargeText";

/** An icon to touch, in a header or at the top of a sheet. */
export function NdIconButton(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly onPress: () => void;
  readonly size?: number;
  readonly disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="items-center justify-center active:opacity-55 disabled:opacity-40"
      style={{ width: ND.touch, height: ND.touch }}
    >
      <NdIcon name={props.icon} size={props.size ?? ND.headerIcon} />
    </Pressable>
  );
}

/** How much a title follows the text size: larger, it would push the content off the screen. */
export const TITLE_MAX_SCALE = 1.6;

/**
 * The top of a page, on the page's own background: nothing separates the two, and what scrolls
 * fades out under it. Draw it before the content; it stays above.
 */
export function NdHeader(props: {
  readonly title: string;
  readonly subtitle?: string;
  /** A bot's face, `ND.headerFace` wide. */
  readonly face?: ReactNode;
  readonly onBack?: () => void;
  /** Touching the title or the face, such as to see the threads of a bot. */
  readonly onPressTitle?: () => void;
  readonly trailing?: ReactNode;
  readonly over?: "list" | "chat";
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const lines = useLargeText() ? 2 : 1;
  const title = (
    <>
      {props.face}
      <View className="min-w-0 flex-1">
        <NdText
          weight="semibold"
          accessibilityRole="header"
          maxFontSizeMultiplier={TITLE_MAX_SCALE}
          numberOfLines={lines}
        >
          {props.title}
        </NdText>
        {props.subtitle === undefined ? null : (
          <NdText
            size="caption"
            className="text-nd-muted"
            maxFontSizeMultiplier={TITLE_MAX_SCALE}
            numberOfLines={lines}
          >
            {props.subtitle}
          </NdText>
        )}
      </View>
    </>
  );
  const titleStyle = {
    minHeight: 52,
    gap: 12,
    paddingLeft: props.face === undefined ? 4 : 0,
  };
  return (
    <View
      className="z-10 bg-nd-canvas"
      style={{
        paddingTop: insets.top,
        paddingLeft: insets.left + (props.onBack ? 6 : ND.gutter - 4),
        paddingRight: insets.right + 8,
      }}
    >
      <View className="flex-row items-center" style={{ minHeight: ND.header }}>
        {props.onBack ? (
          <NdIconButton
            icon="chevron.left"
            label={gt`Back`}
            size={ND.backIcon}
            onPress={props.onBack}
          />
        ) : null}
        {props.onPressTitle ? (
          <Pressable
            accessibilityRole="button"
            onPress={props.onPressTitle}
            className="min-w-0 flex-1 flex-row items-center active:opacity-55"
            style={titleStyle}
          >
            {title}
          </Pressable>
        ) : (
          <View className="min-w-0 flex-1 flex-row items-center" style={titleStyle}>
            {title}
          </View>
        )}
        {props.trailing}
      </View>
      <NdFade edge="top" over={props.over} />
    </View>
  );
}

/** The large title of a page one reaches from the bottom of the screen. */
export function NdRootHeader(props: { readonly title: string; readonly trailing?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="z-10 bg-nd-canvas"
      style={{
        paddingTop: insets.top,
        paddingLeft: insets.left + ND.gutter,
        paddingRight: insets.right + ND.bubbleGutter,
      }}
    >
      <View className="flex-row items-center" style={{ minHeight: ND.rootHeader, paddingTop: 8 }}>
        <NdText
          size="rootTitle"
          accessibilityRole="header"
          // Already large: at the system's largest size one word would not fit the screen.
          maxFontSizeMultiplier={1.2}
          className="min-w-0 flex-1"
        >
          {props.title}
        </NdText>
        {props.trailing}
      </View>
      <NdFade edge="top" />
    </View>
  );
}
