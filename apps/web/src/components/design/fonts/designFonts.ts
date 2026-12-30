/** Which files a text is drawn with. */
import { DEFAULT_DESIGN_FONT, type DesignFont, designFontNamed } from "@yunoo/shared/designFonts";

// Never the interface's font: each person chooses theirs, and the drawing would change with it.
const DEFAULT_STACK = `"${DEFAULT_DESIGN_FONT.face}", system-ui, sans-serif`;

/**
 * What CSS is told for a font that a file names. One that is not there gives the default font, and
 * never the device's own of that name: only some devices would have it, and lines break where the
 * font says. The panel and the export say so.
 */
export const fontStack = (name: string): string => {
  const font = designFontNamed(name);
  return font === undefined || font === DEFAULT_DESIGN_FONT
    ? DEFAULT_STACK
    : `"${font.face}", ${DEFAULT_STACK}`;
};

/** Reads the files that write `text` with a font. Fails when one cannot be read. */
export const loadDesignFont = ({ face }: DesignFont, text: string) =>
  document.fonts.load(`16px "${face}"`, text);

/** Whether a file of the font was asked for and could not be read. */
export const isFontUnread = ({ face }: DesignFont): boolean =>
  [...document.fonts].some(
    ({ family, status }) => status === "error" && family.replace(/["']/g, "") === face,
  );
