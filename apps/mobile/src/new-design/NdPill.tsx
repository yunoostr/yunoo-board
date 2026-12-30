import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { cn } from "../lib/cn";
import { ND } from "./metrics";
import { NdFade } from "./NdFade";
import { NdText } from "./NdText";

/** Two of these share the foot of a page: a word that grows past this no longer fits in its half. */
const PILL_MAX_SCALE = 2;

/** The large button of a page or a sheet. `strong` is the one answer the page is there for. */
export function NdPill(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly strong?: boolean;
  readonly disabled?: boolean;
  /** Keeps its label and refuses a second touch while it works. */
  readonly busy?: boolean;
  readonly className?: string;
}) {
  const { strong, busy } = props;
  const disabled = props.disabled === true || busy === true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, busy: busy === true }}
      disabled={disabled}
      onPress={props.onPress}
      className={cn(
        "flex-row items-center justify-center active:opacity-55",
        strong ? "bg-nd-strong" : "bg-nd-fill",
        props.disabled && "opacity-40",
        props.className,
      )}
      style={{
        minHeight: ND.button,
        gap: 10,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: ND.button / 2,
      }}
    >
      {busy ? (
        <AppActivityIndicator
          colorClassName={strong ? "accent-nd-strong-text" : "accent-nd-fill-text"}
        />
      ) : null}
      <NdText
        weight="medium"
        maxFontSizeMultiplier={PILL_MAX_SCALE}
        className={cn("shrink text-center", strong ? "text-nd-strong-text" : "text-nd-fill-text")}
      >
        {props.label}
      </NdText>
    </Pressable>
  );
}

/** The buttons at the foot of a page, side by side, over what scrolls behind them. */
export function NdPageActions(props: {
  /** Said above the buttons, such as why one is turned off. */
  readonly note?: string | null;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View className="bg-nd-canvas">
      <View pointerEvents="none" className="absolute inset-x-0 top-0">
        <NdFade edge="bottom" />
      </View>
      {props.note ? (
        <NdText
          size="note"
          maxFontSizeMultiplier={PILL_MAX_SCALE}
          className="text-center text-nd-muted"
          style={{ paddingHorizontal: ND.gutter, paddingTop: 6 }}
        >
          {props.note}
        </NdText>
      ) : null}
      <View
        className="flex-row"
        style={{
          gap: 10,
          paddingTop: 8,
          paddingBottom: Math.max(insets.bottom, 10) + 4,
          paddingHorizontal: ND.bubbleGutter,
        }}
      >
        {props.children}
      </View>
    </View>
  );
}
