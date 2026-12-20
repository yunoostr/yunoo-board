import type { AccessibilityActionEvent, AccessibilityActionInfo } from "react-native";

/** What a custom row face needs to stay a row of the list: its press and what a screen reader says. */
export interface ThreadRowBodyInput {
  readonly accessibilityLabel: string;
  readonly accessibilityHint: string;
  /** Set while threads are being selected: the press then toggles this row. */
  readonly selection: { readonly checked: boolean } | null;
  /** Checked while selecting, else whether the thread is the open one. */
  readonly accessibilityState?: { readonly checked: boolean } | { readonly selected: boolean };
  /**
   * The row's pull request, issues, Woke and host pressure, which a screen reader cannot focus as
   * buttons inside the row; unset while selecting.
   */
  readonly accessibilityActions?: ReadonlyArray<AccessibilityActionInfo>;
  readonly onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
  readonly onPress: () => void;
}

/** The input of a thread's custom face: the same accessibility as the list's own row. */
export function threadRowBodyInput(input: {
  readonly accessibilityLabel: string;
  readonly selectionHint: string;
  readonly swipeHint: string;
  readonly selectionMode: boolean;
  readonly multiSelected: boolean;
  readonly selected: boolean;
  readonly accessibilityActions: ReadonlyArray<AccessibilityActionInfo>;
  readonly onAccessibilityAction: (event: AccessibilityActionEvent) => void;
  readonly onPress: () => void;
}): ThreadRowBodyInput {
  return {
    accessibilityLabel: input.accessibilityLabel,
    accessibilityHint: input.selectionMode ? input.selectionHint : input.swipeHint,
    selection: input.selectionMode ? { checked: input.multiSelected } : null,
    accessibilityState: input.selectionMode
      ? { checked: input.multiSelected }
      : { selected: input.selected },
    accessibilityActions: input.selectionMode ? undefined : input.accessibilityActions,
    onAccessibilityAction: input.selectionMode ? undefined : input.onAccessibilityAction,
    onPress: input.onPress,
  };
}
