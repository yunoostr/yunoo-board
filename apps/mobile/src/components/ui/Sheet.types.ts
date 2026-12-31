import type { ReactNode } from "react";

export interface SheetProps {
  readonly title: string;
  readonly children: ReactNode;
  /** Runs once it is gone. */
  readonly onClose: () => void;
  /** Turns false for what is in the sheet to close it. */
  readonly open?: boolean;
  /** Blocks the close button and the swipe, such as while a submit is in flight. */
  readonly dismissDisabled?: boolean;
}
