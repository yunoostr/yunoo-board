import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { isInsideEmoji } from "./emojiText.ts";

/** A piece of a text from a bot or an app. A mark is Yunoo's own: it names what the text hides. */
export interface AppCallPart {
  readonly text: string;
  readonly mark?: true;
  /** Characters of the text it stands for. */
  readonly size: number;
}

/**
 * How a text is read: `prose` keeps its line breaks, `line` marks them so it cannot pass for
 * another line of the card, `address` also marks every character outside ASCII.
 */
export type AppCallTextMode = "prose" | "line" | "address";

// Control, format, separator, ignorable, private and unassigned characters: they draw as nothing or
// as a box, and some reorder the text beside them. Then the fillers and the blank braille.
const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u3164\uffa0]/u;
const LATIN = /\p{Script=Latin}/u;
const LETTER = /\p{L}/u;
// Alphabets that are commonly written against Latin letters with no space between them, and share
// no shape with them. A letter of any other one may be there to pass for a Latin letter.
const BESIDE_LATIN =
  /[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}]/u;
const ACCENT = /[\p{Mn}\p{Me}]/u;
// Accents on one letter past which they cover the lines around it.
const MAX_ACCENTS = 4;
const ADDRESS = /[^@]@[^@]|:\/\//;
const SEPARATORS = {
  prose: /([\s"'“”«»,;<>()[\]{}]+)/u,
  line: /([\s"'“”«»,;<>()[\]{}]+)/u,
  address: /([\s,;<>]+)/u,
} as const;

const codeOf = (char: string) =>
  `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

type Mark = "invisible" | "break" | "tab" | "letter";

const markText = (kind: Mark, char: string, count: number, resolve: M) => {
  const times = count > 1 ? ` ×${count}` : "";
  switch (kind) {
    case "invisible":
      return `${resolve(msg("invisible character"))} ${codeOf(char)}${times}`;
    case "break":
      return `${resolve(msg("line break"))}${times}`;
    case "tab":
      return `${resolve(msg({ context: "the tab character in a text" })`tab`)}${times}`;
    case "letter":
      return ACCENT.test(char) ? `${codeOf(char)}${times}` : `${char} ${codeOf(char)}${times}`;
  }
};

/** A text in parts, where whatever a screen would hide, or would draw as something else, is marked. */
export function appCallTextParts(
  text: string,
  mode: AppCallTextMode,
  resolve: M = mFallback,
): { readonly parts: ReadonlyArray<AppCallPart>; readonly lookAlike: boolean } {
  const parts: AppCallPart[] = [];
  let lookAlike = false;
  let plain = "";
  let mark: { kind: Mark; char: string; count: number; size: number } | null = null;
  const flush = () => {
    if (plain !== "") parts.push({ text: plain, size: plain.length });
    plain = "";
    if (mark !== null) {
      const { kind, char, count, size } = mark;
      parts.push({ text: markText(kind, char, count, resolve), mark: true, size });
    }
    mark = null;
  };
  // A name beside an address in brackets reads as a name.
  const named = mode === "address" && text.includes("<");
  let index = 0;
  let accents = 0;
  for (const word of text.split(SEPARATORS[mode])) {
    const read = word.normalize("NFKC");
    const address = ADDRESS.test(read) || (mode === "address" && (!named || read.includes("@")));
    const mixed = LATIN.test(read);
    for (const char of word) {
      const at = index;
      index += char.length;
      accents = ACCENT.test(char) ? accents + 1 : 0;
      const code = char.codePointAt(0)!;
      let kind: Mark | null = null;
      if (char === "\r" && text[index] === "\n") {
        // The line feed after it says it all.
        continue;
      } else if (char === "\n") {
        kind = mode === "prose" ? null : "break";
      } else if (char === "\t") {
        kind = mode === "prose" ? null : "tab";
      } else if (HIDDEN.test(char)) {
        kind = isInsideEmoji(text, at, code) ? null : "invisible";
      } else if (char !== " " && /\s/u.test(char)) {
        kind = mode === "address" ? "invisible" : null;
      } else if (
        accents > MAX_ACCENTS ||
        (address && code > 0x7e) ||
        (mixed && LETTER.test(char) && !BESIDE_LATIN.test(char.normalize("NFKC")))
      ) {
        kind = "letter";
        lookAlike = true;
      }
      if (kind === null) {
        if (mark !== null) flush();
        plain += char;
      } else if (mark !== null && mark.kind === kind && mark.char === char) {
        mark.count += 1;
        mark.size += char.length;
      } else {
        flush();
        mark = { kind, char, count: 1, size: char.length };
      }
    }
  }
  flush();
  return { parts, lookAlike };
}

// A cut that would hide less than this is not worth a click.
const MIN_HIDDEN = 100;

/** The beginning of a text too long for the card, with how many characters come after it. */
export function appCallTextStart(
  parts: ReadonlyArray<AppCallPart>,
  limit: { readonly characters: number; readonly lines: number },
): { readonly parts: ReadonlyArray<AppCallPart>; readonly hidden: number } | null {
  const start: AppCallPart[] = [];
  let characters = 0;
  let lines = 1;
  for (const part of parts) {
    if (part.mark) {
      if (characters >= limit.characters) break;
      start.push(part);
      characters += part.size;
      continue;
    }
    let taken = "";
    for (const char of part.text) {
      if (characters >= limit.characters || (char === "\n" && lines >= limit.lines)) break;
      if (char === "\n") lines += 1;
      taken += char;
      characters += char.length;
    }
    if (taken !== "") start.push({ text: taken, size: taken.length });
    if (taken.length < part.text.length) break;
  }
  const hidden = parts.reduce((sum, { size }) => sum + size, 0) - characters;
  if (hidden <= 0) return null;
  const rest = parts.reduce((sum, { text }) => sum + text.split("\n").length - 1, 1) - lines;
  return hidden < MIN_HIDDEN && rest < 3 ? null : { parts: start, hidden };
}

// Hebrew, Arabic and the other alphabets written from the right.
const FROM_THE_RIGHT =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const MAX_NAME = 80;

/** A name for the middle of a sentence: on one line, short, and unable to reorder what follows. */
export function appCallName(name: string, resolve: M = mFallback, max = MAX_NAME): string {
  const said = appCallTextParts(name, "line", resolve)
    .parts.map(({ text, mark }) => (mark ? `[${text}]` : text))
    .join("");
  const chars = [...said];
  const short = chars.length > max ? `${chars.slice(0, max).join("")}…` : said;
  return FROM_THE_RIGHT.test(short) ? `\u2068${short}\u2069` : short;
}

/** A text whose direction stays its own, for a screen with no element that isolates one. */
export const appCallIsolated = (text: string) =>
  // An isolate ends with its paragraph.
  text.replace(/[^\n]+/g, (line) => `\u2068${line}\u2069`);

/** Parts as one string, for a screen that cannot tint a mark: brackets set it apart. */
export const appCallPlainText = (parts: ReadonlyArray<AppCallPart>) =>
  parts.map(({ text, mark }) => appCallIsolated(mark ? `[${text}]` : text)).join("");
