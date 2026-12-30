import type { VoiceInputState } from "@yunoo/client-runtime/voice-input";
import { useGT } from "gt-react-native";
import { type ReactNode, type Ref, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  Linking,
  Platform,
  Pressable,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import type { SharedValue } from "react-native-reanimated";

import { composerEditorInset } from "../../components/ComposerSurface";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { ScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import type { ComposerSendPresentation } from "../../features/threads/composerSendPresentation";
import {
  DictationElapsedTime,
  VoiceWaveform,
} from "../../features/voice-input/ComposerDictationControl";
import type { VoiceComposerPresentation } from "../../features/voice-input/voiceInputPresentation";
import { resolveComposerTextRole } from "../../lib/appearancePreferences";
import { cn } from "../../lib/cn";
import { ND } from "../metrics";
import { NdText, useNewDesignTextStyle } from "../NdText";
import { useChatDesign } from "./chatContext";
import { ChatFieldFade } from "./ChatFade";
import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { NdIcon } from "../NdIcon";

const CIRCLE = 34;
const MAX_LINES = 4;

/** The text of the field: the size of the messages, at the size chosen in Appearance. */
export function useChatFieldText(): ScaledTextRole {
  const { fontSize = 17, lineHeight = 23 } = useNewDesignTextStyle("body");
  const { fontScale } = useWindowDimensions();
  return resolveComposerTextRole({ fontSize, lineHeight }, fontScale, Platform.OS);
}

/** The field is one line high, then grows with the text up to four. */
export function useChatFieldEditor(text: ScaledTextRole, value: string) {
  const [contentHeight, setContentHeight] = useState(0);
  const inset = composerEditorInset(text);
  const single = Math.ceil(text.lineHeight) + 2 * inset;
  // An emptied field is one line high at once, before the editor has measured itself again.
  const height =
    value === ""
      ? single
      : Math.max(
          single,
          Math.min(text.lineHeight * MAX_LINES + 2 * inset, contentHeight + 2 * inset),
        );
  return {
    height,
    margin: Math.max(4, (ND.field - single) / 2),
    editorProps: {
      singleLineCentered: value === "" || contentHeight <= text.lineHeight * 1.5,
      scrollEnabled: Platform.OS === "android" || contentHeight >= text.lineHeight * MAX_LINES,
      contentInsetVertical: inset,
      onContentSizeChange: (size: { readonly height: number }) => setContentHeight(size.height),
      style: { flex: 1 },
    },
  };
}

interface Dictation {
  readonly phase: VoiceInputState["phase"];
  readonly presentation: VoiceComposerPresentation;
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly elapsedSeconds: number;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/**
 * The message field of a conversation: « + » beside it, the microphone and the send button inside.
 * It sits on the page's own background, which the messages fade into.
 */
export function ChatComposer({
  finishRef,
  ...props
}: {
  readonly paddingBottom: number;
  readonly contentMaxWidth: number | undefined;
  readonly onHeightChange: ((height: number) => void) | undefined;
  /** Over the field: the list of commands, a warning about the model. */
  readonly above: ReactNode;
  /** In the field, over the text: the quote answered, the files joined, why it can't be sent. */
  readonly joined: ReactNode;
  readonly editor: ReactNode;
  readonly field: Pick<ReturnType<typeof useChatFieldEditor>, "height" | "margin">;
  readonly plusDisabled: boolean;
  readonly onPlus: () => void;
  readonly mic: ReactNode;
  readonly actions: ReactNode;
  /** Set while it listens or writes down what was said. */
  readonly dictation: Dictation | null;
  readonly dictationActions: ReactNode;
  readonly finishRef: Ref<ViewInstance>;
  readonly below: ReactNode;
}) {
  const gt = useGT();
  const { dictation, field } = props;
  return (
    <View
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      className="bg-nd-canvas"
      style={{ paddingTop: 6, paddingBottom: props.paddingBottom }}
    >
      <ChatFieldFade />
      <View
        className="relative w-full self-center"
        style={{ maxWidth: props.contentMaxWidth, paddingLeft: 6, paddingRight: ND.bubbleGutter }}
      >
        {props.above}
        <View className="flex-row items-end" style={{ gap: 2 }}>
          <View style={{ paddingVertical: (ND.field - ND.touch) / 2 }}>
            {dictation === null ? (
              <ChatFieldButton
                icon="plus"
                label={gt`Add to the message`}
                iconSize={26}
                color="accent-nd-text"
                disabled={props.plusDisabled}
                onPress={props.onPlus}
              />
            ) : (
              <ChatFieldButton
                icon="xmark"
                label={gt`Cancel dictation`}
                iconSize={24}
                color="accent-nd-text"
                onPress={dictation.onCancel}
              />
            )}
          </View>
          <View
            className="min-w-0 flex-1 overflow-hidden bg-nd-bubble"
            style={{ borderRadius: ND.field / 2 }}
          >
            {props.joined}
            <View className="flex-row items-end" style={{ minHeight: ND.field, paddingRight: 2 }}>
              <View
                accessibilityElementsHidden={dictation !== null}
                importantForAccessibility={dictation === null ? "auto" : "no-hide-descendants"}
                pointerEvents={dictation === null ? "auto" : "none"}
                className="min-w-0 flex-1"
                style={{
                  height: field.height + field.margin * 2,
                  paddingVertical: field.margin,
                  paddingLeft: 18,
                  opacity: dictation === null ? 1 : 0,
                }}
              >
                {props.editor}
              </View>
              {dictation === null ? (
                <View
                  className="flex-row items-center"
                  style={{ paddingVertical: (ND.field - ND.touch) / 2 }}
                >
                  {props.mic}
                  {props.actions}
                </View>
              ) : null}
              {dictation === null ? null : (
                <View
                  className="absolute inset-x-0 bottom-0 flex-row items-center"
                  style={{ height: ND.field, gap: 10, paddingLeft: 18, paddingRight: 2 }}
                >
                  <DictationStatus {...dictation} />
                  <View className="flex-row items-center">
                    <ChatFieldButton
                      ref={finishRef}
                      icon="checkmark"
                      label={
                        dictation.presentation.confirmationEnabled
                          ? gt`Finish dictation`
                          : (dictation.presentation.statusLabel ?? gt`Preparing voice input`)
                      }
                      circle="strong"
                      busy={!dictation.presentation.confirmationEnabled}
                      onPress={dictation.onConfirm}
                    />
                    {props.dictationActions}
                  </View>
                </View>
              )}
            </View>
          </View>
        </View>
        {props.below}
      </View>
    </View>
  );
}

function DictationStatus(props: Dictation) {
  const { statusLabel } = props.presentation;
  if (props.phase !== "recording") {
    return (
      <NdText
        accessibilityLiveRegion="polite"
        numberOfLines={1}
        size="secondary"
        className="min-w-0 flex-1 text-nd-muted"
      >
        {statusLabel}
      </NdText>
    );
  }
  return (
    <View
      accessible
      accessibilityLabel={statusLabel ?? undefined}
      className="min-w-0 flex-1 flex-row items-center"
      style={{ gap: 10 }}
    >
      <View className="size-[9px] rounded-full bg-nd-negative" />
      <DictationElapsedTime className="text-[17px] text-nd-text" seconds={props.elapsedSeconds} />
      <VoiceWaveform audioLevels={props.audioLevels} />
    </View>
  );
}

const CIRCLES = {
  strong: { background: "bg-nd-strong", icon: "accent-nd-strong-text" },
  fill: { background: "bg-nd-fill", icon: "accent-nd-fill-text" },
} as const;

/** A button beside or inside the field: an icon alone, or in a circle for what it does next. */
export function ChatFieldButton({
  ref,
  ...props
}: {
  readonly ref?: Ref<ViewInstance>;
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly iconSize?: number;
  /** An `accent-…` class. */
  readonly color?: string;
  readonly circle?: keyof typeof CIRCLES;
  readonly disabled?: boolean;
  /** Still pressable for a screen reader, which would lose its place otherwise. */
  readonly busy?: boolean;
  readonly onPress: () => void;
}) {
  const circle = props.circle === undefined ? null : CIRCLES[props.circle];
  const color = circle?.icon ?? props.color ?? "accent-nd-muted";
  const sign =
    props.busy === true ? (
      <AppActivityIndicator size="small" colorClassName="accent-nd-strong-text" />
    ) : props.icon === "stop.fill" ? (
      <View className="size-[11px] rounded-[3px] bg-nd-fill-text" />
    ) : (
      <NdIcon name={props.icon} size={props.iconSize ?? 20} tintColorClassName={color} />
    );
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled === true, busy: props.busy === true }}
      disabled={props.disabled}
      onPress={props.busy === true ? undefined : props.onPress}
      className={cn(
        "size-11 shrink-0 items-center justify-center active:opacity-55",
        props.disabled && circle === null && "opacity-40",
      )}
    >
      {circle === null ? (
        sign
      ) : (
        <View
          className={cn("items-center justify-center rounded-full", circle.background)}
          style={{ width: CIRCLE, height: CIRCLE }}
        >
          {sign}
        </View>
      )}
    </Pressable>
  );
}

/** Quiet until there is something to send. */
export function ChatSendButton(props: {
  readonly label: string;
  readonly icon: ComposerSendPresentation["icon"];
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <ChatFieldButton
      icon={props.icon}
      label={props.label}
      circle={props.disabled ? "fill" : "strong"}
      disabled={props.disabled}
      onPress={props.onPress}
    />
  );
}

export function ChatMicButton({
  ref,
  ...props
}: {
  readonly ref: Ref<ViewInstance>;
  readonly state: VoiceInputState;
  readonly isAvailable: boolean;
  readonly disabled: boolean;
  readonly onStart: () => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  if (!props.isAvailable) return null;
  const openSettings = props.state.phase === "error" && props.state.errorAction === "settings";
  return (
    <View style={{ marginRight: -6 }}>
      <ChatFieldButton
        ref={ref}
        icon="mic"
        iconSize={22}
        label={openSettings ? gt`Open microphone settings` : gt`Start dictation`}
        disabled={props.disabled}
        onPress={
          openSettings
            ? () => {
                props.onCancel();
                void Linking.openSettings();
              }
            : props.onStart
        }
      />
    </View>
  );
}

/** A screen reader moves to the button that took the place of the one that was pressed. */
export function useChatDictationFocus(
  dictating: boolean,
  focus: { readonly start: () => void; readonly finish: () => void },
) {
  const inChat = useChatDesign() !== null;
  const was = useRef(dictating);
  const move = useEffectEvent(() => (dictating ? focus.finish() : focus.start()));
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- screen reader focus belongs to the system
  useEffect(() => {
    if (!inChat || was.current === dictating) return;
    was.current = dictating;
    // TalkBack must have seen the new buttons first.
    const timer = setTimeout(move, 260);
    return () => clearTimeout(timer);
  }, [inChat, dictating]);
}
