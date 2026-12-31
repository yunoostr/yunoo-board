import { type DesignComment, LONGEST_COMMENT } from "@yunoo/client-runtime/state/design-comments";
import type { DesignElement, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotFace } from "../../components/BotFace";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { AppTextInput } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { ND } from "../../new-design/metrics";
import { NdIconButton } from "../../new-design/NdHeader";
import { NdIcon } from "../../new-design/NdIcon";
import { NdText, useNewDesignTextStyle } from "../../new-design/NdText";
import { designName } from "./design-names";
import type { DesignCommenting } from "./useDesignCommenting";

/** Under the drawing: a comment on what was pressed, and all of them. */
export function DesignCommentBar({
  commenting,
  onList,
}: {
  readonly commenting: DesignCommenting;
  readonly onList: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { selected, comments, rows, canComment } = commenting;
  const count = comments.length + rows.length;
  return (
    <View
      className="flex-row"
      style={{
        gap: 10,
        paddingHorizontal: ND.bubbleGutter,
        paddingTop: 12,
        paddingBottom: Math.max(insets.bottom, 12),
      }}
    >
      {canComment ? (
        <BarButton
          isMain
          icon="plus.bubble"
          label={gt({ context: "button, leaves a comment" })`Comment`}
          onPress={() => {
            if (selected === null) commenting.say(gt`First touch what your comment is about.`);
            else commenting.write(selected);
          }}
        />
      ) : null}
      {count === 0 ? null : (
        <BarButton
          isWide={!canComment}
          icon="text.bubble"
          label={String(count)}
          accessibilityLabel={gt`Comments`}
          onPress={onList}
        />
      )}
    </View>
  );
}

/** In place of the bar while a comment is written, over the keyboard. */
export function DesignCommentForm({
  environmentId,
  commenting,
  writing,
  element,
}: {
  readonly environmentId: EnvironmentId;
  readonly commenting: DesignCommenting;
  readonly writing: DesignComment;
  /** Undefined once it was deleted. */
  readonly element: DesignElement | undefined;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const hasKeyboard = useKeyboardState(({ isVisible }) => isVisible);
  const textStyle = useNewDesignTextStyle("body");
  const { bot, blocked } = commenting;
  const isEmpty = writing.text.trim() === "";
  return (
    <View
      className="bg-nd-sheet"
      style={{
        gap: 12,
        paddingHorizontal: ND.bubbleGutter,
        paddingTop: 8,
        paddingBottom: hasKeyboard ? 12 : Math.max(insets.bottom, 12),
        borderTopLeftRadius: ND.sheetRadius,
        borderTopRightRadius: ND.sheetRadius,
      }}
    >
      <View className="flex-row items-center" style={{ paddingLeft: 4 }}>
        <NdText
          weight="semibold"
          accessibilityRole="header"
          numberOfLines={1}
          className="min-w-0 flex-1"
        >
          {element === undefined
            ? gt`This element was deleted.`
            : (designName(element) ?? gt`This element`)}
        </NdText>
        <NdIconButton
          icon="xmark"
          label={gt`Cancel`}
          size={20}
          onPress={() => commenting.stop(false)}
        />
      </View>
      <AppTextInput
        autoFocus
        multiline
        maxLength={LONGEST_COMMENT}
        value={writing.text}
        onChangeText={commenting.type}
        accessibilityLabel={gt({ context: "a note left on a drawing" })`Comment`}
        placeholder={gt`What should change?`}
        textAlignVertical="top"
        className="rounded-3xl border-0 bg-nd-bubble px-4 text-nd-text"
        style={[textStyle, { minHeight: 84, maxHeight: 160 }]}
      />
      <View className="flex-row" style={{ gap: 10 }}>
        <BarButton
          isWide
          label={gt`Keep for later`}
          disabled={isEmpty}
          onPress={() => commenting.stop(true)}
        />
        {blocked !== null || element === undefined ? null : (
          <BarButton
            isMain
            leading={
              bot === null ? undefined : (
                <BotFace
                  environmentId={environmentId}
                  bot={bot}
                  mood="idle"
                  size={ND.iconColumn}
                  smallBadge
                />
              )
            }
            label={gt({ context: "verb, sends the message" })`Send`}
            disabled={isEmpty || commenting.isSending}
            onPress={commenting.send}
          />
        )}
      </View>
    </View>
  );
}

export function BarButton(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly icon?: AppSymbolName;
  /** In place of the icon. */
  readonly leading?: ReactNode;
  readonly isMain?: boolean;
  /** Takes the room that is left, as the main one does. */
  readonly isWide?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const { isMain = false, isWide = isMain, icon, disabled = false } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityValue={
        props.accessibilityLabel === undefined ? undefined : { text: props.label }
      }
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={props.onPress}
      className={cn(
        "flex-row items-center justify-center rounded-full px-5 py-1 active:opacity-55 disabled:opacity-40",
        isMain ? "bg-nd-strong" : "bg-nd-fill",
        isWide && "min-w-0 flex-1",
      )}
      style={{ minHeight: ND.button, gap: 8 }}
    >
      {props.leading ??
        (icon === undefined ? null : (
          <NdIcon
            name={icon}
            tintColorClassName={isMain ? "accent-nd-strong-text" : "accent-nd-fill-text"}
          />
        ))}
      <NdText
        weight="semibold"
        numberOfLines={2}
        className={cn("shrink text-center", isMain ? "text-nd-strong-text" : "text-nd-fill-text")}
      >
        {props.label}
      </NdText>
    </Pressable>
  );
}
