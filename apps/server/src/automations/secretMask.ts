import { WITHHELD } from "../scheduledTasks/webhookUrlToken.ts";

/** A hexadecimal number, its letters in either case. */
const hex = (value: number, width: number) =>
  value
    .toString(16)
    .padStart(width, "0")
    .replace(/[a-f]/g, (digit) => `[${digit}${digit.toUpperCase()}]`);

const BACKSLASH = "(?:\\\\|%(?:25){0,3}5[cC])";
const BACKSLASHES = `(?:${BACKSLASH}(?:u005[cC])?){1,64}`;

/** One character as it is, escaped as in JSON, or encoded as in an address, up to three times over. */
const written = (char: string, afterBackslash: boolean) => {
  const units = Array.from({ length: char.length }, (_, at) => hex(char.charCodeAt(at), 4));
  const bytes = Array.from(new TextEncoder().encode(char), (byte) => hex(byte, 2));
  // A run of backslashes just before has taken the ones that escape this character.
  const [mayEscape, escapes] = afterBackslash
    ? ["", ""]
    : [`${BACKSLASH}{0,7}`, `${BACKSLASH}{1,7}`];
  return [
    `${mayEscape}\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`,
    `${escapes}u${units.join(`${BACKSLASH}{1,7}u`)}`,
    `${mayEscape}${bytes.map((byte) => `%(?:25){0,3}${byte}`).join("")}`,
    ...(char === " " ? ["\\+"] : []),
  ].join("|");
};

// The repetitions are bounded, and a run of backslashes is matched as one: whoever calls chooses
// the text, so it must not be able to make this slow.
const patternOf = (secret: string) => {
  const parts = secret.match(/\\+|[^\\]/gu) ?? [];
  return new RegExp(
    parts
      .map((part, at) =>
        part.startsWith("\\")
          ? BACKSLASHES
          : `(?:${written(part, parts[at - 1]?.startsWith("\\") === true)})`,
      )
      .join(""),
    "gu",
  );
};

/** Withholds `secrets` in a text, however JSON or an address writes them there. */
export const secretMask = (secrets: ReadonlyArray<string>) => {
  let patterns: ReadonlyArray<RegExp> | undefined;
  return (text: string) => {
    // With none of these, a text can only hold a secret as it is: most texts, and far quicker.
    if (!/[\\%+]/.test(text)) {
      return secrets.reduce((rest, each) => rest.replaceAll(each, () => WITHHELD), text);
    }
    patterns ??= secrets.map(patternOf);
    return patterns.reduce((rest, each) => rest.replace(each, WITHHELD), text);
  };
};
