/**
 * The fonts that come with Yunoo, for the text of a design. A file names one by its `name`; the server
 * tells bots which there are, and the screen draws them. Each one's license is free and lets it go
 * into a file that is exported.
 */
export interface DesignFont {
  readonly name: string;
  /** The family its files are declared under, so a font of the device never passes for it. */
  readonly face: string;
  readonly lightest: number;
  readonly heaviest: number;
}

/** What a text is written in that names no font, or one that is not there. */
export const DEFAULT_DESIGN_FONT: DesignFont = {
  name: "Inter",
  face: "Inter Variable",
  lightest: 100,
  heaviest: 900,
};
export const DESIGN_FONTS: ReadonlyArray<DesignFont> = [
  DEFAULT_DESIGN_FONT,
  { name: "Gabarito", face: "Gabarito Variable", lightest: 400, heaviest: 900 },
  { name: "Space Grotesk", face: "Space Grotesk Variable", lightest: 300, heaviest: 700 },
  { name: "Literata", face: "Literata Variable", lightest: 200, heaviest: 900 },
  { name: "Fraunces", face: "Fraunces Variable", lightest: 100, heaviest: 900 },
  { name: "Bagel Fat One", face: "Bagel Fat One", lightest: 400, heaviest: 400 },
  { name: "Caveat", face: "Caveat Variable", lightest: 400, heaviest: 700 },
  { name: "JetBrains Mono", face: "JetBrains Mono Variable", lightest: 100, heaviest: 800 },
];

const plain = (name: string) => name.trim().toLowerCase();

/** The font a file means by `name`, or undefined when it does not come with Yunoo. */
export const designFontNamed = (name: string): DesignFont | undefined =>
  DESIGN_FONTS.find((font) => [font.name, font.face].some((own) => plain(own) === plain(name)));
