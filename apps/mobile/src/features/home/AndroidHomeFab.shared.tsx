import type { ReactNode } from "react";

export function AndroidHomeFabLayout(props: {
  readonly onStartNewTask: () => void;
  /** What the button does, read aloud; "New thread" without it. */
  readonly label?: string;
  readonly children?: ReactNode;
  readonly paneWidth?: number;
  readonly disabled?: boolean;
  readonly reserveSafeAreaBottom?: boolean;
}) {
  return <>{props.children}</>;
}
