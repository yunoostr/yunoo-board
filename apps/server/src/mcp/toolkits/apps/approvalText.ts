import type { AppCallApproval } from "@yunoo/contracts";
import type * as Schema from "effect/Schema";

// Texts longer than this go last, whole.
const LONG_TEXT = 300;
// Past this many characters, or this many filled arguments, the call is refused before anyone is
// asked: nothing is ever cut or left out.
const MAX_TEXT = 10_000;
const MAX_FIELDS = 40;
// A run of one character shown by its code, this long or longer, shows once with its count.
const RUN = 3;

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
// A word with an address or a link in it: a letter that only looks like an ASCII one shows too.
const ADDRESS = /@|:\/\//;
// A word that mixes Latin letters with letters of another alphabet: those letters show too, so
// `gооgle.com` with two Cyrillic о cannot pass for the real name. A whole word in one alphabet
// reads as it is.
const LATIN = /\p{Script=Latin}/u;
const OTHER_LETTER = /[^\P{L}\p{Script=Latin}]/u;

/** A value on one line between quotes, where nothing it contains can pass for something else. */
export const quote = (text: string) => {
  let out = "";
  for (const word of text.split(/(\s+)/)) {
    const address = ADDRESS.test(word);
    const mixed = LATIN.test(word) && OTHER_LETTER.test(word);
    const chars = [...word];
    for (let index = 0; index < chars.length;) {
      const char = chars[index]!;
      const code = char.codePointAt(0)!;
      let run = 1;
      while (chars[index + run] === char) run += 1;
      const escaped = ESCAPES[char];
      if (escaped !== undefined) {
        out += escaped.repeat(run);
        index += run;
      } else if (
        hidden(char) ||
        (address && code > 0x7e) ||
        (mixed && OTHER_LETTER.test(char)) ||
        // A character that stands for another: full-width `＠`, a ligature, a styled letter.
        char.normalize("NFKC") !== char
      ) {
        const hex = code.toString(16).toUpperCase();
        out += run >= RUN ? `\\u{${hex} ×${run}}` : `\\u{${hex}}`.repeat(run);
        index += run;
      } else {
        out += char.repeat(run);
        index += run;
      }
    }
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

// An empty text or a null folds into one line that names them; an empty list or object keeps its
// own line, since it can clear what it names (`labels: []`).
const isBlank = (value: Schema.Json) => value === null || value === "";

/**
 * The whole call in one text, for clients that do not read `appCall`; null when it is too much to
 * read. An answer counts for every request of the thread with the same text, so two calls that
 * differ in anything must never share it: nulls, empty texts, the tool and the account are named.
 */
export const approvalText = (call: AppCallApproval, accountId: string): string | null => {
  const { label, number, unsure } = call.account;
  const account = [
    ...(label ? [quote(label)] : []),
    ...(number === undefined ? [] : [`account ${number}`]),
    ...(unsure ? ["Yunoo cannot tell which account"] : []),
  ].join(", ");
  const where = `${quote(call.app.name)}${account === "" ? "" : ` (${account})`}`;
  const bot = quote(call.bot.name);
  const use = `use ${quote(call.tool.title)} on ${where}.`;
  const askers = call.askers.map(({ name }) => quote(name)).join(", ");
  const head = askers === "" ? `${bot} wants to ${use}` : `${askers} asked ${bot} to ${use}`;
  const lacking = call.askers
    .filter(({ allowed }) => !allowed)
    .map(({ name }) => `${quote(name)} may not ${call.tool.kind} with this account.`);
  const entries = Object.entries(call.arguments);
  const filled = entries.filter(([, value]) => !isBlank(value));
  if (filled.length > MAX_FIELDS) return null;
  const line = ([name, value]: readonly [string, Schema.Json]) =>
    `${nameOf(name)}: ${render(value)}`;
  const long = ([, value]: readonly [string, Schema.Json]) =>
    typeof value === "string" && [...value].length > LONG_TEXT;
  const named = (title: string, blank: "" | null) => {
    const names = entries.filter(([, value]) => value === blank).map(([name]) => nameOf(name));
    return names.length === 0 ? [] : [`${title}: ${names.join(", ")}`];
  };
  const text = [
    [head, ...lacking].join(" "),
    ...filled.filter((entry) => !long(entry)).map(line),
    ...filled.filter(long).map(line),
    ...named("Empty", ""),
    ...named("Empty (null)", null),
    `Tool: ${nameOf(call.tool.name)}. Account: ${nameOf(accountId)}.`,
  ].join("\n");
  return text.length > MAX_TEXT ? null : text;
};
