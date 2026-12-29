import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { type BotLook, botLookOf, type BotLookParts, randomBotLook } from "@yunoo/shared/botLook";
import { useGT } from "gt-react-native";
import { type ReactNode, useRef } from "react";
import {
  AccessibilityInfo,
  Keyboard,
  type LayoutRectangle,
  type ScrollViewInstance,
  type TextInputInstance,
  View,
} from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FullSheet } from "../../components/ui/FullSheet";
import { Notice } from "../../components/ui/Notice";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { useAccessoryNames } from "./accessoryNames";
import { BotLookChoices } from "./BotLookChoices";
import { useColorNames, useShapeNames } from "./lookNames";

/** Where the bot's face is drawn, with room for its hop. */
export const COMPOSED_FACE_SIZE = 112;

type Field = "name" | "role";

/** Room kept under the field being typed in. */
const FIELD_CLEARANCE = 12;

/**
 * Scrolls the field being typed in above the keyboard, on a screen too short for the whole form.
 * It only moves down to a hidden field, and never when the field already shows.
 */
function useFieldInView() {
  const scroll = useRef<ScrollViewInstance>(null);
  const top = -useBarOverlap();
  const place = useRef({ offset: null as number | null, height: 0, block: 0 });
  const fields = useRef<Partial<Record<Field, LayoutRectangle>>>({});
  const focused = useRef<Field | null>(null);
  const reveal = () => {
    const field = focused.current === null ? undefined : fields.current[focused.current];
    const { offset, height, block } = place.current;
    if (field === undefined || height === 0) return;
    const needed = block + field.y + field.height + FIELD_CLEARANCE - height;
    if (needed > (offset ?? top)) scroll.current?.scrollTo({ y: needed, animated: true });
  };
  return {
    scroll,
    onScroll: (y: number) => {
      place.current.offset = y;
    },
    /** The keyboard shortens the form when it opens. */
    onHeight: (height: number) => {
      place.current.height = height;
      reveal();
    },
    onBlock: (y: number) => {
      place.current.block = y;
    },
    onField: (field: Field, layout: LayoutRectangle) => {
      fields.current[field] = layout;
    },
    onFocus: (field: Field) => {
      focused.current = field;
      reveal();
    },
    onBlur: (field: Field) => {
      if (focused.current === field) focused.current = null;
    },
  };
}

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
  const shapeNames = useShapeNames();
  const colorNames = useColorNames();
  const accessoryNames = useAccessoryNames();
  const roleInput = useRef<TextInputInstance>(null);
  const { scroll, ...inView } = useFieldInView();
  const { locked, look, parts, team, submit } = props;
  const pointerEvents = locked ? "none" : "auto";

  const shuffle = () => {
    const next = randomBotLook({
      current: look,
      taken: team.flatMap(({ picture }) =>
        picture.kind === "yunoo" ? [botLookOf(picture).color] : [],
      ),
      parts,
      random: Math.random,
    });
    props.onLookChange(next);
    AccessibilityInfo.announceForAccessibility(
      [
        ...(parts.shapes.length > 1 ? [shapeNames[next.shape]] : []),
        colorNames[next.color],
        accessoryNames[next.accessory],
      ].join(", "),
    );
  };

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
