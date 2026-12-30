/** The fonts an exported file carries: nothing outside of it is ever read when it is opened. */
import type { DesignNode } from "../designTree";
import { runsOf } from "../designText";

/** The font of a text that names none, and what stands in for a character another font lacks. */
const OWN_FONT = "Inter Variable";

const familyOf = (name: string) =>
  name
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .toLowerCase();

interface FontFile {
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
function declaredFonts(): ReadonlyArray<FontFile> {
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

const holds = ({ ranges }: FontFile, code: number) =>
  ranges.length === 0 || ranges.some(([from, to]) => code >= from && code <= to);

/** Whether this device has a font of its own by that name: a sample is then as wide whatever follows it. */
function isOnDevice(name: string): boolean {
  const context = document.createElement("canvas").getContext("2d");
  if (context === null) return true;
  const widthIn = (family: string) => {
    context.font = `72px ${family}`;
    return context.measureText("mmmmmmmmmmlliWQ@&").width;
  };
  return ["monospace", "serif", "sans-serif"].some(
    (other) => widthIn(`${JSON.stringify(name)}, ${other}`) !== widthIn(other),
  );
}

export interface ExportFonts {
  /** Each font by the name the drawing gives it, with the characters it is asked for. */
  readonly used: ReadonlyArray<{ readonly family: string; readonly letters: string }>;
  /** The files that draw the text. */
  readonly files: ReadonlyArray<CSSFontFaceRule>;
  /** The fonts the drawing names that are not among them. */
  readonly named: ReadonlyArray<string>;
  /** Those this device does not have either. */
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
  const visit = ({ element, children }: DesignNode) => {
    const { props, type } = element;
    if (props.hidden === true) return;
    if (type === "text" && shown?.has(element.id) !== false) {
      for (const { text, settings } of runsOf(props)) {
        const name = settings.fontFamily ?? props.fontFamily;
        const family = typeof name === "string" && name.trim() !== "" ? name : OWN_FONT;
        const letters = lettersIn.get(family) ?? new Set();
        for (const letter of text) if (!BLANK.test(letter)) letters.add(letter);
        if (letters.size > 0) lettersIn.set(family, letters);
      }
    }
    children.forEach(visit);
  };
  visit(node);
  const declared = declaredFonts();
  const files = new Set<CSSFontFaceRule>();
  const named: Array<string> = [];
  const strays = new Set<string>();
  for (const [name, letters] of lettersIn) {
    const own = declared.filter(({ family }) => family === familyOf(name));
    if (own.length === 0) named.push(name);
    const usable = [...own, ...declared.filter(({ family }) => family === familyOf(OWN_FONT))];
    for (const letter of letters) {
      const holding = usable.filter((file) => holds(file, letter.codePointAt(0)!));
      if (holding.length === 0) strays.add(letter);
      holding.forEach(({ rule }) => files.add(rule));
    }
  }
  return {
    used: [...lettersIn].map(([family, letters]) => ({ family, letters: [...letters].join("") })),
    files: [...files],
    named,
    missing: named.filter((name) => !isOnDevice(name)),
    strays: [...strays].slice(0, SOME).join(" "),
  };
}

const read = new Map<string, Promise<string>>();
/** A font file as a `data:` address, read once. */
function fontData(url: string): Promise<string> {
  const known = read.get(url);
  if (known !== undefined) return known;
  const reading = (async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The font answered ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    let text = "";
    for (let at = 0; at < bytes.length; at += 0x8000) {
      text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    }
    return `data:font/woff2;base64,${btoa(text)}`;
  })();
  read.set(url, reading);
  // Asked again the next time, once the connection is back.
  reading.catch(() => read.delete(url));
  return reading;
}

const DESCRIPTORS = ["font-family", "font-style", "font-weight", "font-stretch", "unicode-range"];

/** The style sheet that carries the files. Fails when one cannot be read. */
export async function fontSheet(files: ExportFonts["files"]): Promise<string> {
  const rules = await Promise.all(
    files.map(async ({ style, parentStyleSheet }) => {
      const [, address] =
        /url\((["']?)(.*?)\1\)/.exec(style.getPropertyValue("src"))?.slice(1) ?? [];
      if (address === undefined) throw new Error("A font without a file");
      const data = await fontData(
        new URL(address, parentStyleSheet?.href ?? document.baseURI).href,
      );
      const said = DESCRIPTORS.flatMap((name) => {
        const value = style.getPropertyValue(name);
        return value === "" ? [] : [`${name}:${value}`];
      });
      return `@font-face{${said.join(";")};src:url(${data}) format("woff2")}`;
    }),
  );
  return rules.join("\n");
}
