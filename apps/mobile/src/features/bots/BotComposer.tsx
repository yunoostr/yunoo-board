import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { BotLook, BotLookParts } from "@yunoo/shared/botLook";
import { useGT } from "gt-react-native";
import { type ReactNode, useRef } from "react";
import { Keyboard, type TextInputInstance, View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FullSheet } from "../../components/ui/FullSheet";
import { Notice } from "../../components/ui/Notice";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useFieldInView } from "../../components/ui/useFieldInView";
import { cn } from "../../lib/cn";
import { BotLookChoices } from "./BotLookChoices";
import { useLookShuffle } from "./useLookShuffle";

/** Where the bot's face is drawn, with room for its hop. */
export const COMPOSED_FACE_SIZE = 112;

/** The sheet that composes a bot, a new one as one that exists: its face, its name and its role. */
export function BotComposer(props: {
  readonly title: string;
  readonly face: ReactNode;
  readonly name: string;
  readonly role: string;
  readonly onNameChange: (name: string) => void;
  readonly onRoleChange: (role: string) => void;
  readonly look: BotLook;
  /** False while a photo is the bot's face. */
  readonly worn: boolean;
  /** Said above the choices, such as what becomes of the photo. */
  readonly lookNote?: string;
  readonly parts: BotLookParts;
  /** The other bots of the environment. */
  readonly team: ReadonlyArray<Pick<ShownBot, "name" | "picture">>;
  readonly onLookChange: (part: Partial<BotLook>) => void;
  /** Nothing can change any more: it is being saved, or it is done. */
  readonly locked: boolean;
  readonly error: string | null;
  readonly submit: {
    readonly label: string;
    readonly onPress: () => void;
    readonly disabled: boolean;
    readonly loading: boolean;
  };
  readonly dismissLabel: string;
  readonly onDismiss: () => void;
  /** What the bot needs besides its face, its name and its role. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const roleInput = useRef<TextInputInstance>(null);
  const { scroll, ...inView } = useFieldInView<"name" | "role">();
  const { locked, look, parts, team, submit } = props;
  const pointerEvents = locked ? "none" : "auto";

  const shuffle = useLookShuffle({ look, parts, team, onLookChange: props.onLookChange });

  return (
    <FullSheet
      avoidsKeyboard
      ref={scroll}
      onScroll={(event) => inView.onScroll(event.nativeEvent.contentOffset.y)}
      onLayout={(event) => inView.onHeight(event.nativeEvent.layout.height)}
      scrollEventThrottle={16}
      keyboardShouldPersistTaps="handled"
      contentContainerClassName="gap-5 px-5 pt-2 pb-5"
      header={
        <SheetHeader
          title={props.title}
          onCancel={props.onDismiss}
          dismissText={props.dismissLabel}
          accessibilityLabel={props.dismissLabel}
          dismissDisabled={submit.loading}
          textAction={{ label: gt`Surprise me`, onPress: shuffle, disabled: locked }}
        />
      }
      footer={
        <View className="gap-3">
          {props.error === null ? null : <Notice tone="danger" message={props.error} />}
          <Button
            tone="primary"
            fullWidth
            label={submit.label}
            loading={submit.loading}
            disabled={submit.disabled}
            onPress={() => {
              Keyboard.dismiss();
              submit.onPress();
            }}
          />
        </View>
      }
    >
      <View className="items-center">{props.face}</View>
      <View
        className="gap-3"
        pointerEvents={pointerEvents}
        onLayout={(event) => inView.onBlock(event.nativeEvent.layout.y)}
      >
        <View onLayout={(event) => inView.onField("name", event.nativeEvent.layout)}>
          <TextInput
            value={props.name}
            onChangeText={props.onNameChange}
            maxLength={64}
            editable={!locked}
            accessibilityLabel={gt`Its name`}
            placeholder={gt`Its name`}
            autoComplete="off"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => roleInput.current?.focus()}
            onFocus={() => inView.onFocus("name")}
            onBlur={() => inView.onBlur("name")}
            className={cn(
              "text-center text-2xl font-yunoo-bold",
              // An empty name shows its field; a written one reads as the bot's title.
              props.name !== "" && "border-transparent bg-transparent",
            )}
          />
        </View>
        <View
          className="gap-1.5"
          onLayout={(event) => inView.onField("role", event.nativeEvent.layout)}
        >
          <Text
            className="text-sm text-foreground-muted"
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            {gt`Its role`}
          </Text>
          <TextInput
            ref={roleInput}
            value={props.role}
            onChangeText={props.onRoleChange}
            maxLength={120}
            editable={!locked}
            accessibilityLabel={gt`Its role`}
            placeholder={gt`For example: SEO expert`}
            autoComplete="off"
            returnKeyType="done"
            onFocus={() => inView.onFocus("role")}
            onBlur={() => inView.onBlur("role")}
          />
        </View>
      </View>
      <View className="gap-3" pointerEvents={pointerEvents}>
        {props.lookNote === undefined ? null : (
          <Text className="text-center text-sm text-foreground-muted">{props.lookNote}</Text>
        )}
        <BotLookChoices
          look={look}
          worn={props.worn}
          parts={parts}
          team={team}
          onChange={props.onLookChange}
        />
      </View>
      {props.children}
    </FullSheet>
  );
}
