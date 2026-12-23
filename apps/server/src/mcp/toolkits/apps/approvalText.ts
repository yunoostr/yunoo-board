import type * as Schema from "effect/Schema";

// A long text shows this many characters, then says how many more it has.
const LONG_TEXT = 300;
// Past this many characters, the call is too big to show and is refused before anyone is asked.
const MAX_TEXT = 3000;

// Shown by their code: control, format and direction characters, separators other than the space,
// and characters that print as nothing (fillers, blank braille, variation selectors).
const BLANK = new Set([0x34f, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x2800, 0x3164, 0xffa0]);
const BLANK_RANGES = [
  [0x180b, 0x180f],
  [0xfe00, 0xfe0f],
  [0xe0100, 0xe01ef],
] as const;
const hidden = (char: string) => {
  const code = char.codePointAt(0)!;
  return (
    (char !== " " && /[\p{C}\p{Z}]/u.test(char)) ||
    BLANK.has(code) ||
    BLANK_RANGES.some(([from, to]) => code >= from && code <= to)
  );
};
const ESCAPES: Record<string, string> = { '"': '\\"', "\\": "\\\\", "\n": "\\n", "\t": "\\t" };
// An address or a link in the part of a text that would be cut keeps the whole text.
const ADDRESS = /@|:\/\/|www\./i;

/** A value on one line between quotes, where nothing it contains can pass for something else. */
export const quote = (text: string) => {
  let out = "";
  for (const char of text) {
    out +=
      ESCAPES[char] ??
      (hidden(char) ? `\\u{${char.codePointAt(0)!.toString(16).toUpperCase()}}` : char);
  }
  return `"${out}"`;
};

const isList = (value: Schema.Json): value is Schema.JsonArray => Array.isArray(value);

const render = (value: Schema.Json): string => {
  if (typeof value === "string") return quote(value);
  if (value === null || typeof value !== "object") return String(value);
  if (isList(value)) return `[${value.map(render).join(", ")}]`;
  return `{${Object.entries(value)
    .map(([name, item]) => `${quote(name)}: ${render(item)}`)
    .join(", ")}}`;
};

const nameOf = (name: string) => (/^[A-Za-z0-9_.-]+$/.test(name) ? name : quote(name));

/**
 * What the person approving an app call reads: who asks, then every argument on its own line with
 * its name, short ones and lists first, long texts last. Only a long text without an address or a
 * link in its end is cut, and the cut says so. Null when it all would not fit: the call is refused.
 */
export const approvalText = (call: {
  readonly asker: string | undefined;
  readonly bot: string;
  readonly tool: string;
  readonly app: string;
  readonly account: string | null;
  readonly arguments: Readonly<Record<string, Schema.Json>>;
}): string | null => {
  const where = `${quote(call.app)}${call.account ? ` (${quote(call.account)})` : ""}`;
  const head =
    call.asker === undefined
      ? `${quote(call.bot)} wants to use ${quote(call.tool)} on ${where}.`
      : `${quote(call.asker)} asked ${quote(call.bot)} to use ${quote(call.tool)} on ${where}.`;
  const short: Array<string> = [];
  const long: Array<string> = [];
  for (const [name, value] of Object.entries(call.arguments)) {
    const chars = typeof value === "string" ? [...value] : [];
    if (chars.length <= LONG_TEXT || !/\s/.test(chars.join(""))) {
      short.push(`${nameOf(name)}: ${render(value)}`);
      continue;
    }
    // The cut falls between two words, so no word is half shown.
    const kept = chars.slice(0, LONG_TEXT).join("").replace(/\S*$/, "");
    const shown = [...kept].length;
    const rest = chars.slice(shown).join("");
    long.push(
      shown === 0 || ADDRESS.test(rest)
        ? `${nameOf(name)}: ${render(value)}`
        : `${nameOf(name)}: ${quote(kept)} … ${chars.length - shown} more characters`,
    );
  }
  const text = [head, ...short, ...long].join("\n");
  return text.length > MAX_TEXT ? null : text;
};
