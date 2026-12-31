import { useGT } from "gt-react-native";
import {
  type ComponentPropsWithRef,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useState,
} from "react";
import { Platform, ScrollView, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FormSheet } from "react-native-screens";
import { useResolveClassNames } from "uniwind";

import { BottomSheetContext } from "../components/ui/BottomSheetContext";
import { ND } from "./metrics";
import { NdIconButton, TITLE_MAX_SCALE } from "./NdHeader";
import { NdText } from "./NdText";
import { sheetLeft, sheetOpened } from "./open-sheets";
import { maxSheetContentHeight, SHEET_FOOT } from "./sheet-space";

export type NdSheetProps = {
  readonly open: boolean;
  /** Asked to close by the user; the owner then sets `open` to false. */
  readonly onClose: () => void;
  /** The sheet has left the screen, whoever closed it. Open the next page from here. */
  readonly onClosed?: () => void;
  readonly title?: string;
  /** Back to the sheet's previous content. */
  readonly onBack?: () => void;
  /** Beside the title. */
  readonly trailing?: ReactNode;
  /** To follow what is on screen of a long content. */
  readonly scroll?: Pick<
    ComponentPropsWithRef<typeof ScrollView>,
    "ref" | "onLayout" | "onScroll" | "scrollEventThrottle"
  >;
  readonly children: ReactNode;
};

/**
 * The sheet every menu of the new design opens in: as tall as what it holds, up to just under the
 * status bar, then it scrolls. The system presents it, so it follows the finger, can be caught
 * while it moves, closes when pulled down, touched beside or on Android's Back, and only fades
 * with reduced motion.
 */
export function NdSheet(props: NdSheetProps) {
  const containerStyle = useResolveClassNames("bg-nd-sheet");
  const { open, onClosed } = props;
  const [sheet] = useState(() => ({}));
  const close = useEffectEvent(() => props.onClose());
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- lets a notification close the sheet, which it knows nothing about
  useEffect(() => {
    if (open) sheetOpened(sheet, () => close());
  }, [open, sheet]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a sheet unmounted while open never says it left
  useEffect(() => () => sheetLeft(sheet), [sheet]);
  const left = () => {
    sheetLeft(sheet);
    onClosed?.();
  };
  return (
    <FormSheet
      isOpen={open}
      detents="fitToContents"
      preferredCornerRadius={ND.sheetRadius}
      nativeContainerStyle={containerStyle}
      onDismiss={left}
      onNativeDismiss={() => {
        props.onClose();
        left();
      }}
    >
      <BottomSheetContext value>
        <NdSheetBody {...props} />
      </BottomSheetContext>
    </FormSheet>
  );
}

/** What the sheet draws itself, apart from its presentation. */
export function NdSheetBody(
  props: Pick<NdSheetProps, "title" | "onBack" | "trailing" | "scroll" | "children">,
) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboardHeight = useKeyboardState((keyboard) => (keyboard.isVisible ? keyboard.height : 0));
  const { title, onBack, trailing } = props;
  return (
    // Android does not bound the content of a sheet.
    <View
      collapsable={false}
      className="bg-nd-sheet"
      style={{
        maxHeight: maxSheetContentHeight({
          platform: Platform.OS,
          windowHeight: height,
          insets,
          keyboardHeight,
        }),
      }}
    >
      <View
        className="self-center rounded-full bg-nd-faint/50"
        style={{ width: 36, height: 5, marginTop: 8, marginBottom: 10 }}
      />
      {title === undefined && !onBack && trailing === undefined ? null : (
        <View
          className="flex-row items-center"
          style={{
            minHeight: 52,
            paddingLeft: onBack ? 8 : ND.gutter,
            paddingRight: 10,
            marginBottom: 4,
          }}
        >
          {onBack ? (
            <NdIconButton icon="chevron.left" label={gt`Back`} size={26} onPress={onBack} />
          ) : null}
          <NdText
            size="title"
            accessibilityRole="header"
            maxFontSizeMultiplier={TITLE_MAX_SCALE}
            className="min-w-0 flex-1"
          >
            {title}
          </NdText>
          {trailing}
        </View>
      )}
      <ScrollView
        {...props.scroll}
        className="shrink grow-0"
        nestedScrollEnabled
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: SHEET_FOOT }}
      >
        {props.children}
      </ScrollView>
    </View>
  );
}
