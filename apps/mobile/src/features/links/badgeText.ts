/**
 * The one line of text a link's badge shows. It is cut here, not by the native badge, so that a
 * name that comes late takes the room of the first and a site keeps the end of its host. Widths are
 * those of the bundled medium font, in ems.
 */

// From a space to a tilde, in thousandths; badgeText.test.ts reads them again from the font.
const ASCII_WIDTHS = [
  256, 268, 314, 821, 587, 822, 748, 171, 383, 383, 490, 559, 202, 552, 215, 403, 690, 328, 577,
  594, 621, 614, 630, 535, 616, 630, 218, 243, 559, 559, 559, 528, 1018, 678, 614, 724, 694, 571,
  542, 764, 691, 246, 514, 606, 537, 855, 703, 777, 591, 777, 606, 587, 572, 665, 680, 984, 624,
  597, 552, 333, 403, 333, 639, 681, 220, 557, 635, 583, 636, 579, 350, 570, 588, 250, 252, 527,
  237, 907, 587, 599, 635, 636, 382, 511, 405, 587, 539, 781, 520, 571, 468, 441, 246, 441, 559,
];
/** The other marks and letters that names use most. */
const OTHER_WIDTHS: Readonly<Record<string, number>> = {
  "…": 604,
  "’": 224,
  "“": 394,
  "”": 394,
  "«": 471,
  "»": 471,
  "–": 677,
  "·": 215,
  "€": 777,
  œ: 978,
  æ: 924,
  ß: 676,
  ø: 596,
  Ø: 777,
  ł: 265,
  đ: 678,
  ı: 237,
  ď: 725,
  ľ: 326,
};
const SPACE = ASCII_WIDTHS[0]! / 1000;
/** A letter the font lacks comes from the system's, up to this wide. */
const OTHER_WIDTH = 1;
const PICTURE_WIDTH = 1.4;
const ELLIPSIS = "…";
/** Past this much empty room, a badge that takes a shorter name looks broken. */
const MAX_SPARE = 2;
const PICTURE = /\p{Extended_Pictographic}/u;
const JOINED = /^[\p{M}\p{Cf}\u{1f3fb}-\u{1f3ff}]$/u;
/** Reorders the number after it, or breaks the line. */
const UNSAFE = /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu;

function characterWidth(character: string): number {
  const code = character.codePointAt(0)!;
  const known = ASCII_WIDTHS[code - 32] ?? OTHER_WIDTHS[character];
  if (known !== undefined) return known / 1000;
  if (JOINED.test(character)) return 0;
  if (PICTURE.test(character)) return PICTURE_WIDTH;
  // An accented letter is as wide as its letter. The font lacks many past Latin Extended-A.
  const [letter = "", mark] = character.normalize("NFD");
  const base = mark === undefined ? undefined : ASCII_WIDTHS[letter.codePointAt(0)! - 32];
  return base === undefined ? OTHER_WIDTH : base / 1000 + (code < 0x180 ? 0 : 0.1);
}

export function badgeTextWidth(text: string): number {
  let width = 0;
  for (const character of text) width += characterWidth(character);
  return width;
}

/** As many of `characters` as fit, without the space or half an emoji at the cut. */
function fitting(characters: ReadonlyArray<string>, room: number): number {
  let width = 0;
  let count = 0;
  while (count < characters.length) {
    width += characterWidth(characters[count]!);
    if (width > room) break;
    count += 1;
  }
  while (count > 0 && count < characters.length && JOINED.test(characters[count]!)) count -= 1;
  while (count > 0 && /[\s\u200d]/u.test(characters[count - 1]!)) count -= 1;
  return count;
}

export interface BadgeName {
  readonly name: string;
  /** Stays whole: the name gives way first. */
  readonly number: string | null;
  /** A site's host, at the start of `name`: its end is what tells whose site it is. */
  readonly host?: string | undefined;
}

/** What the native badge is given: it draws the number after the text, in grey and smaller. */
export interface BadgeLabel {
  readonly text: string;
  readonly number: string | null;
}

/** A number's text size, of its badge's. */
export const NUMBER_SCALE = 0.92;
/** The gap before the number: ENRMLinkPillAttachment.m and LinkPillSpan.kt. */
const NUMBER_GAP = 0.35;

/** The number is drawn in the regular font, which is no wider than the medium one. */
export function badgeLabelWidth({ text, number }: BadgeLabel): number {
  const width = badgeTextWidth(text);
  return number === null ? width : width + NUMBER_GAP + badgeTextWidth(number) * NUMBER_SCALE;
}

export function fitBadgeText({ name, number, host }: BadgeName, room: number): BadgeLabel {
  const text = name.replace(UNSAFE, " ").trim();
  // A badge always has a name: alone, the number is one.
  if (text === "" && number !== null) return { text: number, number: null };
  const whole = { text, number };
  if (badgeLabelWidth(whole) <= room) return whole;
  const left = room - badgeLabelWidth({ text: ELLIPSIS, number });
  if (host !== undefined && badgeTextWidth(host) > left) {
    const reversed = [...host].reverse();
    const end = reversed.slice(0, fitting(reversed, left)).reverse().join("");
    return { text: `${ELLIPSIS}${end}`, number };
  }
  const characters = [...text];
  const kept = characters.slice(0, fitting(characters, left)).join("");
  return kept === "" && number !== null
    ? { text: number, number: null }
    : { text: `${kept}${ELLIPSIS}`, number };
}

export interface BadgeText extends BadgeLabel {
  /** Room to add around the text, in ems. */
  readonly spare: number;
}

/**
 * What a badge shows once it has a better name than the one it was first drawn with. The message
 * around it must not move, so the new name takes the room of the first, no more and no less; one
 * far shorter would leave a hole, and the badge keeps the first.
 */
export function badgeText(first: string, current: BadgeName, room: number): BadgeText {
  const drawn = fitBadgeText({ ...current, name: first }, room);
  if (first === current.name) return { ...drawn, spare: 0 };
  const width = badgeLabelWidth(drawn);
  const label = fitBadgeText(current, width);
  const spare = width - badgeLabelWidth(label);
  if (spare < 0 || spare > MAX_SPARE) return { ...drawn, spare: 0 };
  if (label.number === null) return { ...label, spare };
  // Before the number, which stays at the end.
  const spaces = Math.floor(spare / SPACE);
  return { ...label, text: label.text + " ".repeat(spaces), spare: spare - spaces * SPACE };
}
