/**
 * The letters of a text as outlines, read from the app's own font files. The browser says where each
 * line starts; from there, letters follow each other by the same rules of the same files.
 */
import type { Font, Glyph } from "fontkit/core";

import { declaredFonts, familyOf, fontData, holds } from "../exportFonts";

/** A font file, wherever it comes from. */
interface LetterFile {
  /** One for each file. */
  readonly key: string;
  readonly family: string;
  readonly isItalic: boolean;
  /** The boldest it says it has. */
  readonly heaviest: number;
  /** Whether it says it has a character, which only the file itself settles. */
  readonly holds: (code: number) => boolean;
  readonly bytes: () => Promise<Uint8Array>;
}

export interface LettersLook {
  /** As CSS lists them, the first one that holds a character writes it. */
  readonly families: ReadonlyArray<string>;
  readonly size: number;
  readonly weight: number;
  readonly isItalic: boolean;
  readonly spacing: number;
}
/** One file as a text uses it. */
export interface LetterFace {
  readonly key: string;
  readonly font: Font;
  /** How far a letter leans for each unit up, where the file has no italic of its own. */
  readonly lean: number;
  /** What thickens a letter, in units of the font, where the file is not as bold as asked. */
  readonly thicker: number;
}
export interface Letter {
  readonly face: LetterFace;
  readonly glyph: Glyph;
  /** What it writes. Empty for a part of the letter before it. */
  readonly text: string;
  /** From where the text starts, y down. */
  readonly x: number;
  readonly y: number;
  /** To the next one. */
  readonly advance: number;
}

/** As a browser slants and thickens a font that has no such file. */
const LEAN = Math.tan((14 * Math.PI) / 180);
const BOLD = 600;
/** The share of its size a letter gets thicker by, which goes down from the first size to the second. */
const thickerAt = (size: number) =>
  1 / 24 + (1 / 32 - 1 / 24) * Math.min(1, Math.max(0, (size - 9) / (36 - 9)));

const reader = async () => {
  const [{ create, registerFormat }, { WOFF2Font }] = await Promise.all([
    import("fontkit/core"),
    import("fontkit/formats/WOFF2Font"),
  ]);
  registerFormat(WOFF2Font);
  return create;
};

const fonts = new Map<string, Promise<Font>>();
function fontOf(file: LetterFile): Promise<Font> {
  const known = fonts.get(file.key);
  if (known !== undefined) return known;
  const reading = (async () => {
    const [create, bytes] = await Promise.all([reader(), file.bytes()]);
    const font = create(bytes);
    if ("fonts" in font) throw new Error("A font file of several fonts");
    return font;
  })();
  fonts.set(file.key, reading);
  reading.catch(() => fonts.delete(file.key));
  return reading;
}

/** Those that come with the app. */
const ownFiles = (): ReadonlyArray<LetterFile> =>
  declaredFonts().map((file) => {
    const { family, rule } = file;
    const said = (name: string) => rule.style.getPropertyValue(name);
    return {
      key: said("src"),
      family,
      isItalic: /italic|oblique/.test(said("font-style")),
      heaviest: Number(said("font-weight").split(" ").at(-1)) || 400,
      holds: (code) => holds(file, code),
      bytes: async () => (await fontData(rule)).bytes,
    };
  });

async function faceOf(file: LetterFile, look: LettersLook): Promise<LetterFace> {
  const font = await fontOf(file);
  const { wght, opsz } = font.variationAxes;
  const kept = (value: number, { min, max }: { min: number; max: number }) =>
    Math.min(max, Math.max(min, value));
  const settings = {
    ...(wght && { wght: kept(look.weight, wght) }),
    ...(opsz && { opsz: kept(look.size, opsz) }),
  };
  const lean = look.isItalic && !file.isItalic ? LEAN : 0;
  const thicker =
    look.weight >= BOLD && file.heaviest < BOLD ? font.unitsPerEm * thickerAt(look.size) : 0;
  return {
    key: [file.key, ...Object.values(settings), lean, thicker].join(),
    font: Object.keys(settings).length === 0 ? font : font.getVariation(settings),
    lean,
    thicker,
  };
}

/** The files that may write a text, the first choice first. */
function filesFor({ families, isItalic }: LettersLook): ReadonlyArray<LetterFile> {
  const declared = ownFiles();
  return families.flatMap((name) => {
    const own = declared.filter(({ family }) => family === familyOf(name));
    const styled = own.filter((file) => file.isItalic === isItalic);
    // Of two files that hold a character, CSS takes the one declared last.
    return (styled.length === 0 ? own : styled).toReversed();
  });
}

/** Goes on the letter before it, or draws nothing by itself. */
const JOINED = /^(?:\p{M}|\p{Cf})$/u;

/**
 * Each letter and its place. Null when a character is in no file of the app: the device has drawn it
 * with a font that cannot be read.
 */
export async function lettersOf(
  text: string,
  look: LettersLook,
): Promise<ReadonlyArray<Letter> | null> {
  const files = filesFor(look);
  // The device's own font of that name writes it, whatever comes after.
  const [first] = look.families;
  if (first === undefined || !files.some(({ family }) => family === familyOf(first))) return null;
  const faces = new Map<LetterFile, LetterFace>();
  const parts: Array<{ readonly face: LetterFace; text: string }> = [];
  for (const letter of text) {
    const code = letter.codePointAt(0)!;
    const last = parts.at(-1);
    if (last !== undefined && JOINED.test(letter) && last.face.font.hasGlyphForCodePoint(code)) {
      last.text += letter;
      continue;
    }
    let found: LetterFace | undefined;
    for (const file of files) {
      if (!file.holds(code)) continue;
      const face = faces.get(file) ?? (await faceOf(file, look));
      faces.set(file, face);
      if (!face.font.hasGlyphForCodePoint(code)) continue;
      found = face;
      break;
    }
    if (found === undefined) return null;
    if (last?.face === found) last.text += letter;
    else parts.push({ face: found, text: letter });
  }
  // As CSS has it, letters that are spaced out are never joined.
  const features = look.spacing === 0 ? {} : { liga: false, clig: false };
  let x = 0;
  return parts.flatMap(({ face, text }) => {
    const { glyphs, positions } = face.font.layout(text, features);
    const unit = look.size / face.font.unitsPerEm;
    return glyphs.map((glyph, index) => {
      const { xAdvance, xOffset, yOffset } = positions[index]!;
      const letters = String.fromCodePoint(...glyph.codePoints);
      const advance = xAdvance * unit + (glyph.isMark ? 0 : look.spacing);
      const letter = { face, glyph, text: letters, x: x + xOffset * unit, y: -yOffset * unit };
      x += advance;
      return { ...letter, advance };
    });
  });
}
