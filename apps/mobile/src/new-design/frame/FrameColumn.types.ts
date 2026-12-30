import type { ReactNode } from "react";

export interface FrameColumnProps {
  readonly children: ReactNode;
  /** The frame's bottom icons are under this column, so nothing below it needs clearing. */
  readonly aboveBottomBar?: boolean;
  readonly insetHorizontally?: boolean;
}
