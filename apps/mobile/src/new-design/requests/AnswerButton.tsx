import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { cn } from "../../lib/cn";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";

/** An answer over the message field: what it is, and under it what it does. */
export function AnswerButton(props: {
  readonly title: string;
  readonly effect?: string | undefined;
  /** The dark one: it lets something happen. */
  readonly strong?: boolean;
  readonly icon?: AppSymbolName;
  /** A word at the end: "Suggested". */
  readonly mark?: string | undefined;
  readonly leading?: ReactNode;
  readonly role?: "button" | "checkbox" | "radio";
  readonly checked?: boolean;
  readonly disabled?: boolean;
  /** Beside another one, each takes half of the width. */
  readonly half?: boolean;
  readonly onPress: () => void;
}) {
  const { strong, role = "button" } = props;
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={[props.title, props.effect, props.mark].filter(Boolean).join(". ")}
      accessibilityState={{
        disabled: props.disabled === true,
        ...(role === "button" ? {} : { checked: props.checked === true }),
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "flex-row items-center gap-3 px-4 active:opacity-70 disabled:opacity-40",
        props.half && "min-w-0 flex-1",
        strong ? "bg-nd-strong" : "bg-nd-fill",
      )}
      style={{ minHeight: 56, paddingVertical: 9, borderRadius: ND.bubbleRadius }}
    >
      {props.leading}
      <View className="min-w-0 flex-1">
        <NdText weight="medium" className={strong ? "text-nd-strong-text" : "text-nd-fill-text"}>
          {props.title}
        </NdText>
        {props.effect ? (
          <NdText
            size="secondary"
            className={strong ? "text-nd-strong-text opacity-70" : "text-nd-fill-muted"}
          >
            {props.effect}
          </NdText>
        ) : null}
      </View>
      {props.mark ? (
        <NdText size="secondary" className="shrink-0 text-nd-fill-muted">
          {props.mark}
        </NdText>
      ) : null}
      {props.icon ? (
        <NdIcon
          name={props.icon}
          size={20}
          tintColorClassName={strong ? "accent-nd-strong-text" : "accent-nd-fill-text"}
        />
      ) : null}
    </Pressable>
  );
}

/** The round box before a choice that can be taken with others. */
export function CheckMark(props: { readonly on: boolean }) {
  return (
    <View
      className={cn(
        "size-6 shrink-0 items-center justify-center rounded-full",
        props.on ? "bg-nd-strong" : "bg-nd-canvas",
      )}
    >
      {props.on ? (
        <NdIcon name="checkmark" size={16} tintColorClassName="accent-nd-strong-text" />
      ) : null}
    </View>
  );
}

/** One line over the answers: why they cannot be given, or that one was not sent. */
export function AnswerNote(props: {
  readonly children: string;
  readonly tone?: "quiet" | "plain" | "failed";
}) {
  const { tone = "quiet" } = props;
  return (
    <NdText
      size="secondary"
      accessibilityRole={tone === "failed" ? "alert" : "text"}
      accessibilityLiveRegion="polite"
      className={cn(
        "px-1.5 pb-1",
        tone === "quiet" && "text-nd-muted",
        tone === "failed" && "text-nd-negative",
      )}
    >
      {props.children}
    </NdText>
  );
}

/** A second choice, under the answers. */
export function QuietButton(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="items-center justify-center px-4 active:opacity-55 disabled:opacity-40"
      style={{ minHeight: ND.touch }}
    >
      <NdText size="secondary" className="text-nd-muted">
        {props.label}
      </NdText>
    </Pressable>
  );
}

export function OfflineNote(props: { readonly machine: string | null }) {
  const gt = useGT();
  return (
    <AnswerNote tone="plain">
      {props.machine === null
        ? gt`The machine does not respond. You can answer once it is back.`
        : gt`The machine ${{ machine: props.machine }} does not respond. You can answer once it is back.`}
    </AnswerNote>
  );
}

/** In place of the answers while the person writes: what the message will do, and the way back. */
export function FoldedAnswers(props: { readonly children: string; readonly onUnfold: () => void }) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={gt`Shows the answers`}
      onPress={props.onUnfold}
      className="flex-row items-center gap-3 px-2 active:opacity-55"
      style={{ minHeight: ND.touch }}
    >
      <NdText size="secondary" className="min-w-0 flex-1 text-nd-muted">
        {props.children}
      </NdText>
      <NdIcon name="chevron.up" size={18} tintColorClassName="accent-nd-muted" />
    </Pressable>
  );
}
