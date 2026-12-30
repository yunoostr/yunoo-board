import { useGT } from "gt-react-native";
import type { ComponentProps, ReactNode } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScopedVariables, useResolveClassNames } from "uniwind";

import { AppTextInput, type AppTextInputProps } from "../../components/ui/AppText";
import { FitSheet } from "../../components/ui/FitSheet";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { ND } from "../metrics";
import { NdIconButton, TITLE_MAX_SCALE } from "../NdHeader";
import { NdText, useNewDesignTextStyle } from "../NdText";

const NO_NATIVE_HEADER = { headerShown: false } as const;

interface SheetTitleProps {
  readonly title: string;
  readonly subtitle?: string;
  /** Beside the title, before the cross. */
  readonly trailing?: ReactNode;
  readonly closeLabel?: string;
  readonly onClose: () => void;
}

/** The top of a sheet that is a route of its own: its title, and the cross that closes it. */
function SheetTitle(props: SheetTitleProps) {
  const gt = useGT();
  return (
    <View
      className="flex-row items-center"
      style={{ minHeight: 60, paddingTop: 12, paddingLeft: ND.gutter, paddingRight: 10 }}
    >
      {/* The system's bar would lie over this one. */}
      <NativeStackScreenOptions options={NO_NATIVE_HEADER} />
      <View className="min-w-0 flex-1" style={{ paddingVertical: 4 }}>
        <NdText
          size="title"
          accessibilityRole="header"
          maxFontSizeMultiplier={TITLE_MAX_SCALE}
          numberOfLines={2}
          ellipsizeMode="middle"
        >
          {props.title}
        </NdText>
        {props.subtitle ? (
          <NdText
            size="secondary"
            className="text-nd-muted"
            maxFontSizeMultiplier={TITLE_MAX_SCALE}
            numberOfLines={2}
          >
            {props.subtitle}
          </NdText>
        ) : null}
      </View>
      {props.trailing}
      <NdIconButton icon="xmark" label={props.closeLabel ?? gt`Close`} onPress={props.onClose} />
    </View>
  );
}

/** A sheet that keeps the height of its route, over a list or a page that scrolls. */
export function NdRouteSheet(
  props: SheetTitleProps & {
    /** Android shows it as a page of its own, up to the status bar. */
    readonly fullScreenOnAndroid?: boolean;
    readonly children: ReactNode;
  },
) {
  const { fullScreenOnAndroid, children, ...title } = props;
  const insets = useSafeAreaInsets();
  return (
    <View
      collapsable={false}
      className="flex-1 bg-nd-sheet"
      style={
        fullScreenOnAndroid && Platform.OS === "android" ? { paddingTop: insets.top } : undefined
      }
    >
      <SheetTitle {...title} />
      {children}
    </View>
  );
}

/** A form in a sheet: as tall as what it holds on Android, above the keyboard on both. */
export function NdFormSheet(
  props: SheetTitleProps & {
    readonly children: ReactNode;
    readonly footer?: ReactNode;
  },
) {
  const { children, footer, ...title } = props;
  const { backgroundColor } = useResolveClassNames("bg-nd-sheet");
  const surface = typeof backgroundColor === "string" ? backgroundColor : "transparent";
  return (
    // The sheet below paints today's surfaces: here they are the new design's single one.
    <ScopedVariables
      variables={{
        "--color-sheet": surface,
        "--color-sheet-solid": surface,
        "--color-header": surface,
      }}
    >
      <FitSheet
        avoidsKeyboard
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerClassName=""
        contentContainerStyle={{ paddingBottom: 12 }}
        header={<SheetTitle {...title} />}
        footer={
          footer === undefined ? undefined : (
            <View style={{ gap: 10, paddingHorizontal: FOOTER_GUTTER }}>{footer}</View>
          )
        }
      >
        {children}
      </FitSheet>
    </ScopedVariables>
  );
}

// iOS's sheet already insets its foot by the gutter of the buttons.
const FOOTER_GUTTER = Platform.OS === "android" ? ND.bubbleGutter : 0;

/** A text field on a sheet: a soft fill and no outline. */
export function NdField(props: AppTextInputProps) {
  const textStyle = useNewDesignTextStyle("body");
  const { multiline, style, ...field } = props;
  const box: ComponentProps<typeof AppTextInput>["style"] = {
    minHeight: multiline ? 104 : ND.field,
    paddingHorizontal: 18,
    paddingVertical: multiline ? 14 : 10,
    borderRadius: multiline ? ND.bubbleRadius : ND.field / 2,
    textAlignVertical: multiline ? "top" : "center",
  };
  return (
    <AppTextInput
      {...field}
      multiline={multiline}
      placeholderTextColorClassName="accent-nd-muted"
      className="border-0 bg-nd-bubble text-nd-text"
      // A line height on one line would push the text off its middle on iOS.
      style={[multiline ? textStyle : { fontSize: textStyle.fontSize }, box, style]}
    />
  );
}

/** A sentence under a title or in place of rows. */
export function SheetNote(props: { readonly children: string; readonly selectable?: boolean }) {
  return (
    <NdText
      selectable={props.selectable}
      size="secondary"
      className="text-nd-muted"
      style={{ paddingHorizontal: ND.gutter, paddingVertical: 8 }}
    >
      {props.children}
    </NdText>
  );
}
