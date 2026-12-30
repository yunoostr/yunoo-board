import { HeaderHeightContext } from "@react-navigation/elements";

import { NativeColumnContent } from "../../native/NativeColumnContent.ios";
import type { FrameColumnProps } from "./FrameColumn.types";
import { useFrameCanvas } from "./FrameSurface";
import { ListFade } from "./ListFade";

/** The room under a header drawn by the frame. UIKit measures the safe areas left in it. */
export function FrameColumn(props: FrameColumnProps) {
  const canvas = useFrameCanvas();
  return (
    <NativeColumnContent backgroundColor={canvas} insetHorizontally={props.insetHorizontally}>
      {/* The header is above the page here, not over it: nothing to clear. */}
      <HeaderHeightContext value={0}>
        {props.children}
        {props.aboveBottomBar ? <ListFade edge="bottom" /> : null}
      </HeaderHeightContext>
    </NativeColumnContent>
  );
}
