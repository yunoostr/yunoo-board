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

/** What an escape stands for, whatever wrote it; one that is not ASCII is left out. */
const unescaped = (text: string) =>
  text
    .replace(/%(?:25){0,3}([0-7][0-9a-fA-F])/g, (_, byte: string) =>
      String.fromCharCode(Number.parseInt(byte, 16)),
    )
    .replace(
      /\\+u(?:([0-9a-fA-F]{4})|\{([0-9a-fA-F]{1,6})\})/g,
      (_, unit: string | undefined, point: string | undefined) => {
        const code = Number.parseInt(unit ?? point ?? "", 16);
        return code < 128 ? String.fromCharCode(code) : "";
      },
    )
    .replaceAll("\\", "")
    .replaceAll("+", " ");

/**
 * The longest part of `secret` that `unescaped` text always has when it holds the secret: none of
 * what reads as an escape, nor the digits just after, which an escape before them can take.
 */
const landmarkOf = (secret: string) => {
  const parts = secret
    .split(/[\\%]|[^\x20-\x7e]|u(?=[0-9a-fA-F{])/)
    .map((part) => part.replace(/^\{?[0-9a-fA-F]{0,8}\}?/, ""));
  const longest = parts.reduce((best, part) => (part.length > best.length ? part : best), "");
  return longest.length < 4 ? null : longest.replaceAll("+", " ");
};

/** Around a cut, more than a secret takes however it is escaped. */
const CUT_REACH = 8_192;

/** Finds `secrets` in a text, however JSON or an address writes them there. */
export const secretMask = (secrets: ReadonlyArray<string>) => {
  const known = secrets.map((secret) => {
    let pattern: RegExp | undefined;
    return {
      secret,
      landmark: landmarkOf(secret),
      pattern: () => (pattern ??= patternOf(secret)),
    };
  });
  const within = (text: string) => {
    const plain = unescaped(text);
    return known.filter(({ landmark }) => landmark === null || plain.includes(landmark));
  };
  return {
    /** `text` with the secrets withheld. */
    text: (text: string) =>
      // With none of these, a text can only hold a secret as it is: most texts, and far quicker.
      /[\\%+]/.test(text)
        ? within(text).reduce((rest, { pattern }) => rest.replace(pattern(), WITHHELD), text)
        : known.reduce((rest, { secret }) => rest.replaceAll(secret, () => WITHHELD), text),
    /** The last place, `at` or before, that cuts `text` through no secret. */
    cut: (text: string, at: number) => {
      if (text.length <= at) return text.length;
      const from = Math.max(0, at - CUT_REACH);
      const near = text.slice(from, at + CUT_REACH);
      const places = within(near).flatMap(({ pattern }) =>
        Array.from(near.matchAll(pattern()), ({ 0: found, index }) => ({
          from: from + index,
          to: from + index + found.length,
        })),
      );
      let place = at;
      for (;;) {
        const through = places.find((each) => each.from < place && place < each.to);
        if (through === undefined) return place;
        place = through.from;
      }
    },
  };
};
