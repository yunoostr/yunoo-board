import type { ReactNode } from "react";
import { Pressable, ScrollView } from "react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { cn } from "../../lib/cn";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";

const KEY = { height: 46, radius: 14, gap: 6, above: 4, below: 8 } as const;

/** The room the row of keys takes over the keyboard. */
export const TERMINAL_KEYS_HEIGHT = KEY.above + KEY.height + KEY.below;

/** The keys the most used come first; the end of the row slides in. */
const FIRST_KEYS = ["esc", "tab", "ctrl", "up", "down", "slash", "dash"];

export function terminalKeysInOrder<Key extends { readonly key: string }>(
  keys: ReadonlyArray<Key>,
): { readonly first: ReadonlyArray<Key>; readonly rest: ReadonlyArray<Key> } {
  return {
    first: FIRST_KEYS.flatMap((name) => keys.filter(({ key }) => key === name)),
    rest: keys.filter(({ key }) => !FIRST_KEYS.includes(key)),
  };
}

/** The keys a phone's keyboard does not have, in one row over it. */
export function TerminalKeys(props: { readonly children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      className="grow-0 bg-nd-canvas"
      showsHorizontalScrollIndicator={false}
      // The first touch is for the key: the keyboard stays open.
      keyboardShouldPersistTaps="always"
      contentContainerStyle={{
        gap: KEY.gap,
        paddingHorizontal: 12,
        paddingTop: KEY.above,
        paddingBottom: KEY.below,
      }}
    >
      {props.children}
    </ScrollView>
  );
}

export function TerminalKey(
  props: {
    readonly onPress: () => void;
    /** Held for the next key, such as ctrl. */
    readonly active?: boolean | undefined;
  } & (
    | { readonly label: string }
    | { readonly icon: AppSymbolName; readonly accessibilityLabel: string }
  ),
) {
  const { active, onPress } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"label" in props ? props.label : props.accessibilityLabel}
      accessibilityState={active === undefined ? undefined : { selected: active }}
      onPress={onPress}
      className={cn(
        "items-center justify-center px-1.5 active:opacity-55",
        active ? "bg-nd-strong" : "bg-nd-bubble",
      )}
      style={{ minWidth: ND.touch, height: KEY.height, borderRadius: KEY.radius }}
    >
      {"label" in props ? (
        <NdText
          size="secondary"
          maxFontSizeMultiplier={1.4}
          className={active ? "text-nd-strong-text" : undefined}
        >
          {props.label}
        </NdText>
      ) : (
        <NdIcon name={props.icon} size={ND.smallIcon} />
      )}
    </Pressable>
  );
}
