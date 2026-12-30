import { View } from "react-native";
import { FormSheet } from "react-native-screens";
import { useResolveClassNames } from "uniwind";

import { OutsideFrameSurface } from "../../new-design/frame/OutsideFrameSurface";
import { BottomSheetContext } from "./BottomSheetContext";
import type { PaneSheetProps } from "./PaneSheet.types";
export type { PaneSheetProps } from "./PaneSheet.types";

function PaneSheetView({ children, ...props }: PaneSheetProps) {
  const containerStyle = useResolveClassNames("bg-sheet");
  return (
    <FormSheet {...props} prefersGrabberVisible nativeContainerStyle={containerStyle}>
      <BottomSheetContext value>
        <View collapsable={false} className="flex-1 bg-sheet">
          {children}
        </View>
      </BottomSheetContext>
    </FormSheet>
  );
}

/** A native sheet holding a pane that draws its own bar. */
export function PaneSheet(props: PaneSheetProps) {
  return (
    <OutsideFrameSurface>
      <PaneSheetView {...props} />
    </OutsideFrameSurface>
  );
}
