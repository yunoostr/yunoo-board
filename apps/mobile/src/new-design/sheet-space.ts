/** Below the last row of a sheet, above what the system keeps for its home indicator. */
export const SHEET_FOOT = 18;
/** What stays visible of the page above the tallest sheet, under the status bar. */
const SHEET_TOP_GAP = 24;

/**
 * The tallest a sheet's content can be. The system keeps the bottom inset under the content and
 * lifts the sheet above the keyboard by itself; content taller than what is left is cut at its
 * foot instead of scrolling, so it gives that room up here.
 */
export function maxSheetContentHeight(input: {
  readonly platform: string;
  readonly windowHeight: number;
  readonly insets: { readonly top: number; readonly bottom: number };
  /** 0 while it is closed. */
  readonly keyboardHeight: number;
}): number {
  const { insets, keyboardHeight } = input;
  // iOS measures the keyboard from the edge of the screen, Android from the navigation bar.
  const lift =
    input.platform === "ios" ? Math.max(0, keyboardHeight - insets.bottom) : keyboardHeight;
  return Math.max(0, input.windowHeight - insets.top - SHEET_TOP_GAP - insets.bottom - lift);
}
