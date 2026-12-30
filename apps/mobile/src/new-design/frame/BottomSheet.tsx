import type { ReactNode } from "react";
import { View } from "react-native";
import { FormSheet } from "react-native-screens";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";

import { BottomSheetContext } from "../../components/ui/BottomSheetContext";
import { ND } from "../metrics";

/**
 * The new design's sheet: as tall as what it holds, with only a grabber above it. The system
 * draws it, so dragging it down, tapping beside it and Android's Back close it.
 */
export function BottomSheet(props: {
  readonly open: boolean;
  /** Asked to close by the user; the owner then sets `open` to false. */
  readonly onClose: () => void;
  /** The sheet has left the screen, whoever closed it. */
  readonly onClosed?: () => void;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const containerStyle = useResolveClassNames("bg-nd-sheet");
  return (
    <FormSheet
      isOpen={props.open}
      detents="fitToContents"
      preferredCornerRadius={ND.sheetRadius}
      nativeContainerStyle={containerStyle}
      onDismiss={props.onClosed}
      onNativeDismiss={() => {
        props.onClose();
        props.onClosed?.();
      }}
    >
      <BottomSheetContext value>
        <View
          collapsable={false}
          className="bg-nd-sheet"
          style={{ paddingBottom: Math.max(insets.bottom, 10) }}
        >
          <View
            className="mt-2 self-center rounded-full bg-nd-faint/50"
            style={{ width: 36, height: 5 }}
          />
          <View style={{ paddingTop: 8, paddingBottom: 10 }}>{props.children}</View>
        </View>
      </BottomSheetContext>
    </FormSheet>
  );
}
