import { useGT } from "gt-react-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Keyboard, Pressable, ScrollView, View } from "react-native";

import { cn } from "../../lib/cn";
import { ND } from "../metrics";
import { NdIconButton, TITLE_MAX_SCALE } from "../NdHeader";
import { NdSheet, type NdSheetProps } from "../NdSheet";
import { NdText } from "../NdText";
import { ChatSheetContext, type CloseChatSheet } from "./chatContext";

/** What opens from the bottom of a conversation. Mounted while open. */
export function ChatSheet(props: {
  /** `acted` when a row closed it to do something, rather than the user leaving it. */
  readonly onClosed: (acted: boolean) => void;
  readonly scroll?: NdSheetProps["scroll"];
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const afterwards = useRef<(() => void) | undefined>(undefined);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the keyboard is the system's; it would cover the sheet
  useEffect(() => Keyboard.dismiss(), []);
  const close: CloseChatSheet = (then) => {
    if (!open) return;
    afterwards.current = then;
    setOpen(false);
  };
  return (
    <NdSheet
      open={open}
      {...(props.scroll === undefined ? {} : { scroll: props.scroll })}
      onClose={() => setOpen(false)}
      onClosed={() => {
        const next = afterwards.current;
        props.onClosed(next !== undefined);
        next?.();
      }}
    >
      <ChatSheetContext value={close}>{props.children}</ChatSheetContext>
    </NdSheet>
  );
}

export function ChatSheetTitle(props: {
  readonly title: string;
  readonly onBack?: () => void;
  /** A short word at the end of the line, such as an hour. */
  readonly trailing?: string;
}) {
  const gt = useGT();
  return (
    <View
      className="mb-1 min-h-[52px] flex-row items-center"
      style={{ paddingHorizontal: ND.gutter }}
    >
      {props.onBack ? (
        <View className="-ml-3">
          <NdIconButton icon="chevron.left" label={gt`Back`} size={26} onPress={props.onBack} />
        </View>
      ) : null}
      <NdText
        accessibilityRole="header"
        numberOfLines={2}
        size="title"
        maxFontSizeMultiplier={TITLE_MAX_SCALE}
        className="min-w-0 flex-1 py-1"
      >
        {props.title}
      </NdText>
      {props.trailing ? (
        <NdText size="secondary" className="ml-3 shrink-0 tabular-nums text-nd-faint">
          {props.trailing}
        </NdText>
      ) : null}
    </View>
  );
}

/** Between two groups of rows. */
export const ChatSheetGap = () => <View className="h-3.5" />;

export function ChatSheetLabel(props: { readonly children: string }) {
  return (
    <NdText
      accessibilityRole="header"
      size="secondary"
      className="pb-1.5 pt-3.5 text-nd-faint"
      style={{ paddingHorizontal: ND.gutter }}
    >
      {props.children}
    </NdText>
  );
}

/** A few short choices side by side. More than fit slide sideways. */
export function ChatSheetSegments<Value extends string>(props: {
  readonly label: string;
  readonly choices: ReadonlyArray<{
    readonly value: Value;
    readonly label: string;
    /** Not to be had for now: a press may say why. */
    readonly dimmed?: boolean;
  }>;
  readonly value: Value | null;
  readonly onChange: (value: Value) => void;
}) {
  const wide = props.choices.length > 3;
  const buttons = props.choices.map((choice) => {
    const on = choice.value === props.value;
    return (
      <Pressable
        key={choice.value}
        accessibilityRole="radio"
        accessibilityLabel={choice.label}
        accessibilityState={{ checked: on, disabled: choice.dimmed === true }}
        onPress={() => props.onChange(choice.value)}
        className={cn(
          "items-center justify-center rounded-full px-3 active:opacity-55",
          !wide && "min-w-0 flex-1",
          on && "bg-nd-fill",
          choice.dimmed && "opacity-45",
        )}
        style={{ minHeight: ND.touch }}
      >
        <NdText
          numberOfLines={wide ? 1 : 2}
          weight={on ? "medium" : "regular"}
          className={cn("text-center", on ? "text-nd-fill-text" : "text-nd-muted")}
        >
          {choice.label}
        </NdText>
      </Pressable>
    );
  });
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={props.label} className="my-0.5">
      {wide ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-0.5 px-3"
        >
          {buttons}
        </ScrollView>
      ) : (
        <View className="flex-row gap-0.5 px-3">{buttons}</View>
      )}
    </View>
  );
}
