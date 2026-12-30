/** Which fonts a text is drawn with, and which files those are. */
import type { DesignProps } from "@yunoo/contracts";
import { DEFAULT_DESIGN_FONT, type DesignFont, designFontNamed } from "@yunoo/shared/designFonts";

/** One that comes with Yunoo, or one that was imported. */
export interface TextFont extends Omit<DesignFont, "letter"> {
  /** The file kept beside the design, of an imported one. */
  readonly asset?: string;
}
export interface ImportedFont extends TextFont {
  readonly asset: string;
}
export const isImported = (font: TextFont): font is ImportedFont => font.asset !== undefined;

const FACE = "design-font-";
/** Of its own, so two fonts of one name are never taken for each other. */
export const importedFont = (
  name: string,
  file: { readonly asset: string; readonly lightest: number; readonly heaviest: number },
): ImportedFont => ({ name, face: `${FACE}${file.asset}`, ...file });

/** What a text, or a part of one, says of its font. Undefined for one that is not there. */
export function fontSaid({ fontFamily, fontFile }: DesignProps): TextFont | undefined {
  if (typeof fontFamily !== "string" || fontFamily.trim() === "") return DEFAULT_DESIGN_FONT;
  if (typeof fontFile === "object" && fontFile !== null && !Array.isArray(fontFile)) {
    const { asset, lightest, heaviest } = fontFile as { readonly [key: string]: unknown };
    if (
      typeof asset === "string" &&
      /^[0-9a-f]{64}$/.test(asset) &&
      typeof lightest === "number" &&
      typeof heaviest === "number"
    ) {
      return importedFont(fontFamily, { asset, lightest, heaviest });
    }
  }
  return designFontNamed(fontFamily);
}

// Never the interface's font: each person chooses theirs, and the drawing would change with it.
const DEFAULT_STACK = `"${DEFAULT_DESIGN_FONT.face}", system-ui, sans-serif`;

/**
 * What CSS is told for the font that a text says. One that is not there gives the default font, and
 * never the device's own of that name: only some devices would have it, and lines break where the
 * font says. The panel and the export say so.
 */
export const fontStack = (said: DesignProps): string => {
  const font = fontSaid(said);
  return font === undefined || font === DEFAULT_DESIGN_FONT
    ? DEFAULT_STACK
    : `"${font.face}", ${DEFAULT_STACK}`;
};

/** Reads the files that write `text` with a font that comes with Yunoo. Fails when one cannot be. */
export const loadDesignFont = ({ face }: TextFont, text: string) =>
  document.fonts.load(`16px "${face}"`, text);

/** Whether a file of the font was asked for and could not be read. */
export const isFontUnread = ({ face }: TextFont): boolean =>
  [...document.fonts].some(
    ({ family, status }) => status === "error" && family.replace(/["']/g, "") === face,
  );
