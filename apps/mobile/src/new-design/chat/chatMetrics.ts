import { ND } from "../metrics";

/** The sizes of a conversation, in points at 390 wide. */
export const CHAT = {
  /** How much of the width a bubble may take, and one that holds a table or code. */
  bubbleShare: 0.82,
  wideShare: 0.92,
  radius: ND.bubbleRadius,
  padding: { horizontal: 15, top: 10, bottom: 11 },
  /** Between two people, and between two bubbles of the same one. */
  turnGap: 14,
  nearGap: 4,
  /** The line that says what goes on now, or who is waited for. It never changes height. */
  lastLine: ND.touch,
} as const;

/** The room left for the text of a bubble that takes `share` of the width. */
export const bubbleTextWidth = (contentWidth: number, share: number) =>
  Math.max(0, contentWidth * share - CHAT.padding.horizontal * 2);
