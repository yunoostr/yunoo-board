/** The fonts an exported file carries: nothing outside of it is ever read when it is opened. */
import { DEFAULT_DESIGN_FONT } from "@yunoo/shared/designFonts";

import type { DesignNode } from "../designTree";
import { runsOf } from "../designText";
import { isImported } from "../fonts/designFonts";
import { type FontUse, fontUse } from "../fonts/fontsOfText";
import { importedByFace, importedState } from "../fonts/importedFonts";
import { listItems } from "../text/designLists";

export const familyOf = (name: string) =>
  name
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .toLowerCase();

export interface FontFile {
  readonly family: string;
  readonly rule: CSSFontFaceRule;
  /** From and to, both held. None for a font that says nothing of its characters. */
  readonly ranges: ReadonlyArray<readonly [number, number]>;
}

const rangesOf = (range: string): FontFile["ranges"] =>
  [...range.matchAll(/U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/gi)].map(([, from, to]) => [
    Number.parseInt(from!.replaceAll("?", "0"), 16),
    Number.parseInt(to ?? from!.replaceAll("?", "F"), 16),
  ]);

/** Each font file this page declares. */
export function declaredFonts(): ReadonlyArray<FontFile> {
  const found: Array<FontFile> = [];
  const read = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSFontFaceRule) {
        found.push({
          family: familyOf(rule.style.getPropertyValue("font-family")),
          rule,
          ranges: rangesOf(rule.style.getPropertyValue("unicode-range")),
        });
      } else if (rule instanceof CSSGroupingRule) read(rule.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      read(sheet.cssRules);
    } catch {
      // A sheet of another site, such as an extension's, cannot be read, and is not the app's.
    }
  }
  return found;
}

export const holds = ({ ranges }: FontFile, code: number) =>
  ranges.length === 0 || ranges.some(([from, to]) => code >= from && code <= to);

const drawnMarks = new Map<string, string>();
/** How a letter comes out in `family`, in the finest numbers a browser gives. */
function marksOf(family: string, letter: string): string {
  const key = `${family} ${letter}`;
  const known = drawnMarks.get(key);
  if (known !== undefined) return known;
  const pen = document.createElement("canvas").getContext("2d");
  if (pen === null) return "";
  pen.font = `200px ${family}`;
  const { width, ...ink } = pen.measureText(letter);
  const marks = [
    width,
    ink.actualBoundingBoxLeft,
    ink.actualBoundingBoxRight,
    ink.actualBoundingBoxAscent,
    ink.actualBoundingBoxDescent,
  ].join();
  drawnMarks.set(key, marks);
  return marks;
}
/** No font has it: it comes out as the box that stands for what is not there. */
const NO_LETTER = "\u0378";
/**
 * An imported font does not say its characters. One it lacks comes out as if the font were not there,
 * or as its empty box when no other font has it either.
 */
const importedHolds = (face: string, letter: string) =>
  ["serif", "monospace"].some((other) => {
    const marks = marksOf(`"${face}", ${other}`, letter);
    return marks !== marksOf(other, letter) && marks !== marksOf(`"${face}", ${other}`, NO_LETTER);
  });

export interface ExportFonts {
  /** Each family that writes the drawing, with the characters it is asked for. */
  readonly used: ReadonlyArray<{ readonly family: string; readonly letters: string }>;
  /** The files that draw the text: those of the app, and the names of the imported ones. */
  readonly files: ReadonlyArray<CSSFontFaceRule | string>;
  /** The fonts the drawing names that are not there: their text is in the default one. */
  readonly missing: ReadonlyArray<string>;
  /** Characters that no file holds, a few of them. */
  readonly strays: string;
}

const SOME = 8;
/** Characters that draw nothing. */
const BLANK = /[\s\p{C}\u{FE00}-\u{FE0F}]/u;

/** What the texts in `node` are drawn with: all but the hidden ones, or those among `shown`. */
export function exportFonts(node: DesignNode, shown?: ReadonlySet<string>): ExportFonts {
  const lettersIn = new Map<string, Set<string>>();
  const missing = new Set<string>();
  const imported = new Set<string>();
  const add = ({ name, font }: FontUse, text: string) => {
    const wanted = [...text].filter((letter) => !BLANK.test(letter));
    if (wanted.length === 0) return;
    const isThere =
      font !== undefined && (!isImported(font) || importedState(font.asset) !== "missing");
    if (!isThere) missing.add(name);
    const { face } = isThere ? font : DEFAULT_DESIGN_FONT;
    if (isThere && isImported(font)) imported.add(face);
    const letters = lettersIn.get(face) ?? new Set();
    for (const letter of wanted) letters.add(letter);
    lettersIn.set(face, letters);
  };
  const visit = ({ element, children }: DesignNode) => {
    const { props, type } = element;
    if (props.hidden === true) return;
    if (type === "text" && shown?.has(element.id) !== false) {
      const runs = runsOf(props);
      for (const run of runs) add(fontUse(props, run), run.text);
      for (const { marker } of listItems(props, runs) ?? []) add(fontUse(props), marker);
    }
    children.forEach(visit);
  };
  visit(node);
  const declared = declaredFonts();
  const files = new Set<CSSFontFaceRule | string>();
  const strays = new Set<string>();
  const filesOf = (face: string) => declared.filter(({ family }) => family === familyOf(face));
  for (const [face, letters] of lettersIn) {
    const usable = [...new Set([...filesOf(face), ...filesOf(DEFAULT_DESIGN_FONT.face)])];
    // One that is still to come is asked for too: the export then fails, and says so.
    if (imported.has(face)) files.add(face);
    const isIn = importedByFace(face) !== undefined;
    for (const letter of letters) {
      if (isIn && importedHolds(face, letter)) continue;
      const holding = usable.filter((file) => holds(file, letter.codePointAt(0)!));
      if (holding.length === 0) strays.add(letter);
      holding.forEach(({ rule }) => files.add(rule));
    }
  }
  return {
    used: [...lettersIn].map(([family, letters]) => ({ family, letters: [...letters].join("") })),
    files: [...files],
    missing: [...missing],
    strays: [...strays].slice(0, SOME).join(" "),
  };
}

interface FontData {
  readonly bytes: Uint8Array;
  /** The same as a `data:` address. */
  readonly address: string;
}
const withAddress = (bytes: Uint8Array, mimeType: string): FontData => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return { bytes, address: `data:${mimeType};base64,${btoa(text)}` };
};

const read = new Map<string, Promise<FontData>>();
/** A font file, read once. */
export function fontData({ style, parentStyleSheet }: CSSFontFaceRule): Promise<FontData> {
  const [, address] = /url\((["']?)(.*?)\1\)/.exec(style.getPropertyValue("src"))?.slice(1) ?? [];
  if (address === undefined) return Promise.reject(new Error("A font without a file"));
  const url = new URL(address, parentStyleSheet?.href ?? document.baseURI).href;
  const known = read.get(url);
  if (known !== undefined) return known;
  const reading = (async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The font answered ${response.status}`);
    return withAddress(new Uint8Array(await response.arrayBuffer()), "font/woff2");
  })();
  read.set(url, reading);
  // Asked again the next time, once the connection is back.
  reading.catch(() => read.delete(url));
  return reading;
}

const DESCRIPTORS = ["font-family", "font-style", "font-weight", "font-stretch", "unicode-range"];

/** A list of families as CSS has it, each with the name that other apps know it by as well. */
export const withKnownNames = (families: string): string =>
  families
    .replace(/"([^"]+) Variable"/g, '$&, "$1"')
    .replace(/^"?(design-font-[0-9a-f]+)"?/, (face, plain: string) => {
      const name = importedByFace(plain)?.font.name.replace(/["\\\p{Cc}]/gu, "");
      return name === undefined ? face : `${face}, "${name}"`;
    });

const importedRules = new Map<string, string>();
function importedRule(face: string): string {
  const known = importedRules.get(face);
  if (known !== undefined) return known;
  const file = importedByFace(face);
  if (file === undefined) throw new Error("A font that is not there");
  const { lightest, heaviest } = file.font;
  const rule = `@font-face{font-family:"${face}";font-weight:${lightest} ${heaviest};src:url(${withAddress(new Uint8Array(file.bytes), file.mimeType).address})}`;
  importedRules.set(face, rule);
  return rule;
}

/** The style sheet that carries the files. Fails when one cannot be read. */
export async function fontSheet(files: ExportFonts["files"]): Promise<string> {
  const rules = await Promise.all(
    files.map(async (file) => {
      if (typeof file === "string") return importedRule(file);
      const { address } = await fontData(file);
      const said = DESCRIPTORS.flatMap((name) => {
        const value = file.style.getPropertyValue(name);
        return value === "" ? [] : [`${name}:${value}`];
      });
      return `@font-face{${said.join(";")};src:url(${address}) format("woff2")}`;
    }),
  );
  return rules.join("\n");
}
