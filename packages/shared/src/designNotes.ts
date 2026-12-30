/**
 * Notes: texts written on a sheet of color (`note`). The sheet is as wide as the text's box and goes
 * as far down as its words, with room around them and a least height that both follow the size of the
 * letters.
 */
import type { DesignElement, DesignProps } from "@yunoo/contracts";

type Element = Pick<DesignElement, "type" | "props">;

export const isDesignNote = ({ type, props }: Element): boolean =>
  type === "text" && typeof props.note === "string";

/** The colors a note is offered in: dark letters are read on each. */
export const DESIGN_NOTE_COLORS = {
  yellow: "#f6d978",
  pink: "#f2b0cf",
  blue: "#a8d3f5",
  green: "#b5dea0",
  orange: "#f7c08a",
  violet: "#cdbcf2",
} as const;

/** What a new note says of itself, beside its place and its words. */
export const NEW_DESIGN_NOTE = {
  note: DESIGN_NOTE_COLORS.yellow,
  grow: "height",
  width: 212,
  fontSize: 16,
  lineHeight: 1.4,
} as const satisfies DesignProps;

/** Around the words, how short the sheet may be and how round its corners are, in font sizes. */
export const DESIGN_NOTE = { padding: 1, height: 6.5, radius: 0.25 } as const;
