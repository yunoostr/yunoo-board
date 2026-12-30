/** The lines of a list. The canvas, the ruler, the field and the export all lay them out from here. */
import type { DesignProps } from "@yunoo/contracts";
import type { CSSProperties } from "react";

import type { DesignRun } from "../designText";

export interface DesignListItem {
  /** Without the space after it. */
  readonly marker: string;
  /** What is written on its line, never nothing: an empty line has a character without a width. */
  readonly parts: ReadonlyArray<DesignRun>;
  readonly style: CSSProperties;
}

/** Takes a line's height and no width. */
const NO_WIDTH = "\u200b";
/** Between a marker and its text. It does not break, nor go away at the end. */
export const MARKER_SPACE = "\u00a0";
const NO_RUN: DesignRun = { id: "none", order: "a0", text: "", settings: {} };

/**
 * How far in the text of a list starts, in shares of its size. The same for all its lines and on every
 * device, and wide enough for the widest number in a font whose letters are all of one width.
 */
const indentOf = ({ list, letterSpacing }: DesignProps, count: number) => {
  const characters = list === "bullet" ? 2 : String(count).length + 2;
  const spacing = typeof letterSpacing === "number" ? Math.max(0, letterSpacing) : 0;
  const width = list === "bullet" ? 1.25 : 0.65 * characters;
  return Math.round((width + spacing * characters) * 1000) / 1000;
};

/** One item for each line that was typed, or null for a text that is no list. */
export function listItems(
  props: DesignProps,
  runs: ReadonlyArray<DesignRun>,
): ReadonlyArray<DesignListItem> | null {
  const { list } = props;
  if (list !== "bullet" && list !== "number") return null;
  const lines: Array<{ readonly parts: Array<DesignRun>; readonly from: DesignRun }> = [
    { parts: [], from: runs[0] ?? NO_RUN },
  ];
  for (const run of runs) {
    run.text.split("\n").forEach((text, index) => {
      if (index > 0) lines.push({ parts: [], from: run });
      if (text !== "") lines.at(-1)!.parts.push({ ...run, text });
    });
  }
  // A margin: a marker goes outside of its line, padding included.
  const marginInlineStart = `${indentOf(props, lines.length)}em`;
  return lines.map(({ parts, from }, index) => {
    const marker = list === "bullet" ? "•" : `${index + 1}.`;
    const [first] = parts;
    // The color of the text, unless none of the line has it.
    const color = parts.every(({ settings }) => typeof settings.color === "string")
      ? first?.settings.color
      : undefined;
    return {
      marker,
      parts: first === undefined ? [{ ...from, text: NO_WIDTH }] : parts,
      style: {
        display: "list-item",
        listStylePosition: "outside",
        listStyleType: JSON.stringify(marker + MARKER_SPACE),
        marginInlineStart,
        ...(typeof color === "string" && { color }),
      },
    };
  });
}
