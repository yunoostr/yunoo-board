/** The sizes of the new design, in points at 390 wide. Nothing here draws a line or a shadow. */
export const ND = {
  /** From the edge of the screen to a list, and to the text of a page. */
  gutter: 20,
  /** From the edge of the screen to the bubbles and the buttons at the bottom. */
  bubbleGutter: 16,
  touch: 44,
  header: 60,
  rootHeader: 68,
  /** A row with one line, with two, and a bot in the list of discussions. */
  row: 52,
  tallRow: 64,
  botRow: 78,
  rowGap: 14,
  iconColumn: 24,
  /** Icons: in a row, in a header, and the one that goes back. Their stroke is the same. */
  icon: 22,
  headerIcon: 24,
  backIcon: 28,
  smallIcon: 18,
  /** The state of a thread, in the icon column of its row. */
  stateIcon: 17,
  iconStroke: 1.7,
  /** Bots' faces: in the discussions, in a header, in a list, beside a name. */
  botFace: 52,
  headerFace: 44,
  rowFace: 40,
  smallFace: 32,
  emptyFace: 88,
  button: 50,
  field: 48,
  sheetRadius: 32,
  bubbleRadius: 21,
  /** The text that scrolls fades out under a header over this much, and over the bottom edge. */
  listFade: { top: 8, bottom: 14 },
  chatFade: { top: 24, bottom: 16 },
} as const;

/**
 * Text sizes. `tracking` is in ems. Every role follows the text size chosen in Appearance and the
 * system's; `useNewDesignTextStyle` applies the first, React Native the second.
 */
export const ND_TEXT = {
  figure: { size: 44, line: 52, tracking: -0.04, weight: "bold" },
  rootTitle: { size: 32, line: 40, tracking: -0.032, weight: "bold" },
  profileTitle: { size: 28, line: 34, tracking: -0.028, weight: "bold" },
  title: { size: 24, line: 30, tracking: -0.024, weight: "bold" },
  body: { size: 17, line: 23, tracking: -0.014, weight: "regular" },
  secondary: { size: 15, line: 20, tracking: -0.009, weight: "regular" },
  caption: { size: 14, line: 18, tracking: -0.006, weight: "regular" },
  note: { size: 13, line: 18, tracking: 0, weight: "regular" },
} as const;

export type NewDesignTextRole = keyof typeof ND_TEXT;
