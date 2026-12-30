/**
 * The fonts that come with Yunoo, for the text of a design. A file names one by its `name`; the server
 * tells bots which there are, and the screen draws them. Each one's license is free and lets it go
 * into a file that is exported.
 */
import type { DesignProps } from "@yunoo/contracts";

export interface DesignFont {
  readonly name: string;
  /** The family its files are declared under, so a font of the device never passes for it. */
  readonly face: string;
  readonly lightest: number;
  readonly heaviest: number;
  /**
   * How wide a letter is on average, as a share of the size, for the server, which cannot measure a
   * text. A test of the editor compares it with what a browser draws.
   */
  readonly letter: number;
}

/** What a text is written in that names no font, or one that is not there. */
export const DEFAULT_DESIGN_FONT: DesignFont = {
  name: "Inter",
  face: "Inter Variable",
  lightest: 100,
  heaviest: 900,
  letter: 0.46,
};
export const DESIGN_FONTS: ReadonlyArray<DesignFont> = [
  DEFAULT_DESIGN_FONT,
  { name: "Gabarito", face: "Gabarito Variable", lightest: 400, heaviest: 900, letter: 0.42 },
  {
    name: "Space Grotesk",
    face: "Space Grotesk Variable",
    lightest: 300,
    heaviest: 700,
    letter: 0.465,
  },
  { name: "Literata", face: "Literata Variable", lightest: 200, heaviest: 900, letter: 0.46 },
  { name: "Fraunces", face: "Fraunces Variable", lightest: 100, heaviest: 900, letter: 0.455 },
  { name: "Bagel Fat One", face: "Bagel Fat One", lightest: 400, heaviest: 400, letter: 0.435 },
  { name: "Caveat", face: "Caveat Variable", lightest: 400, heaviest: 700, letter: 0.33 },
  {
    name: "JetBrains Mono",
    face: "JetBrains Mono Variable",
    lightest: 100,
    heaviest: 800,
    letter: 0.6,
  },
];

const plain = (name: string) => name.trim().toLowerCase();

/** The font a file means by `name`, or undefined when it does not come with Yunoo. */
export const designFontNamed = (name: string): DesignFont | undefined =>
  DESIGN_FONTS.find((font) => [font.name, font.face].some((own) => plain(own) === plain(name)));

/**
 * How far in the text of a list starts, in shares of its size, and 0 for a text that is none. The same
 * for all its lines and on every device, and wide enough for the widest number in a font whose letters
 * are all of one width.
 */
export const designListIndent = ({ list, letterSpacing }: DesignProps, count: number): number => {
  if (list !== "bullet" && list !== "number") return 0;
  const characters = list === "bullet" ? 2 : String(count).length + 2;
  const spacing = typeof letterSpacing === "number" ? Math.max(0, letterSpacing) : 0;
  const width = list === "bullet" ? 1.25 : 0.65 * characters;
  return Math.round((width + spacing * characters) * 1000) / 1000;
};
