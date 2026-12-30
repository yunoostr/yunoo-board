import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { BotLook, BotLookParts } from "@yunoo/shared/botLook";
import { useGT } from "gt-react-native";
import { type ReactNode, useRef, useState } from "react";
import { type TextInputInstance, View } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";

import { AppBar } from "../../components/ui/AppBar";
import { AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useLookShuffle } from "../../features/bots/useLookShuffle";
import { ND } from "../metrics";
import { NdPageActions } from "../NdPill";
import { NdText, useNewDesignTextStyle } from "../NdText";
import { BotLookPicker } from "./BotLookPicker";

const FACE_SIZE = 116;
/** While its name or its role is typed. */
const TYPING_FACE_SIZE = 96;

/** The page that says who a bot is, a new one as one that exists: its face, its name, its role. */
export function BotFormPage(props: {
  readonly title: string;
  readonly renderFace: (size: number) => ReactNode;
  readonly name: string;
  readonly role: string;
  readonly onNameChange: (name: string) => void;
  readonly onRoleChange: (role: string) => void;
  readonly look: BotLook;
  /** False while a photo is the bot's face. */
  readonly worn: boolean;
  /** Said above the choices, such as what becomes of the photo. */
  readonly lookNote?: string | null;
  readonly parts: BotLookParts;
  /** The other bots of the environment. */
  readonly team: ReadonlyArray<Pick<ShownBot, "name" | "picture">>;
  readonly onLookChange: (part: Partial<BotLook>) => void;
  /** Nothing can change any more: it is being saved, or it is done. */
  readonly locked: boolean;
  /** Leaving asks first. */
  readonly guarded: boolean;
  readonly onBack: () => void;
  readonly error: string | null;
  /** The pills at the foot of the page. */
  readonly actions: ReactNode;
  /** What the bot needs besides its face, its name and its role. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const nameStyle = useNewDesignTextStyle("profileTitle");
  const roleStyle = useNewDesignTextStyle("body");
  const roleInput = useRef<TextInputInstance>(null);
  const typing = useKeyboardState((keyboard) => keyboard.isVisible);
  const [part, setPart] = useState<keyof BotLook>("shape");
  const { locked, look, parts, team, onLookChange } = props;
  const shuffle = useLookShuffle({ look, parts, team, onLookChange });
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={props.title}
        onBack={props.onBack}
        guardBack={props.guarded}
        actions={[
          {
            accessibilityLabel: gt`Surprise me`,
            icon: "dice",
            disabled: locked,
            onPress: shuffle,
          },
        ]}
      />
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
        <ScreenScrollView
          className="flex-1 bg-nd-canvas"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 16 }}
        >
          <View className="items-center">
            {props.renderFace(typing ? TYPING_FACE_SIZE : FACE_SIZE)}
          </View>
          <AppTextInput
            className="min-h-0 rounded-none border-0 bg-transparent text-center font-yunoo-bold text-nd-text"
            style={[
              nameStyle,
              {
                minHeight: ND.touch,
                marginTop: 8,
                paddingHorizontal: ND.gutter,
                paddingVertical: 4,
              },
            ]}
            value={props.name}
            onChangeText={props.onNameChange}
            placeholder={gt`Its name`}
            accessibilityLabel={gt`Its name`}
            maxLength={64}
            editable={!locked}
            autoComplete="off"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => roleInput.current?.focus()}
          />
          <AppTextInput
            ref={roleInput}
            className="min-h-0 rounded-none border-0 bg-transparent text-center text-nd-muted"
            style={[
              roleStyle,
              { minHeight: ND.touch, paddingHorizontal: ND.gutter, paddingVertical: 4 },
            ]}
            value={props.role}
            onChangeText={props.onRoleChange}
            placeholder={gt({ context: "of a bot: placeholder of its role" })`What it does`}
            accessibilityLabel={gt`Its role`}
            maxLength={120}
            editable={!locked}
            autoComplete="off"
            returnKeyType="done"
          />
          {/* The keyboard leaves room for what is typed, and nothing else. */}
          {typing ? null : (
            <View pointerEvents={locked ? "none" : "auto"} style={{ paddingTop: 10 }}>
              {props.lookNote ? (
                <NdText
                  size="caption"
                  className="text-center text-nd-muted"
                  style={{ paddingHorizontal: ND.gutter, paddingBottom: 10 }}
                >
                  {props.lookNote}
                </NdText>
              ) : null}
              <BotLookPicker
                look={look}
                worn={props.worn}
                parts={parts}
                team={team}
                part={part}
                onPartChange={setPart}
                onChange={onLookChange}
              />
              {props.children}
            </View>
          )}
        </ScreenScrollView>
        {props.error === null ? null : (
          <NdText
            size="secondary"
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="text-nd-negative"
            style={{ paddingHorizontal: ND.gutter, paddingTop: 4, paddingBottom: 10 }}
          >
            {props.error}
          </NdText>
        )}
        <NdPageActions>{props.actions}</NdPageActions>
      </KeyboardAvoidingView>
    </View>
  );
}
