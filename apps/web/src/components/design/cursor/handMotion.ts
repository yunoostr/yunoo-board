/** How a hand changes shape and moves. Times are in milliseconds. */
import { HAND_AT_REST, HAND_TYPING, type HandOutline, type HandPoint } from "./hands";

export const TRAVEL_MS = 900;
export const MORPH_MS = 360;
/** Between an open and a closed hand. */
export const GRIP_MS = 220;
export const STROKE_MS = 600;
const LETTER_MS = 105;
/** The pen leans with its stroke by no more than this, in degrees. */
export const LEAN = 9;

export const eased = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
/** Goes a little too far, then comes back. */
export const sprung = (t: number) => {
  const at = eased(t) * 0.25 + t * 0.75 - 1;
  return 1 + 2.25 * at ** 3 + 1.25 * at ** 2;
};

export const between = (from: number, to: number, t: number) => from + (to - from) * t;
export const pointBetween = (from: HandPoint, to: HandPoint, t: number): HandPoint => [
  between(from[0], to[0], t),
  between(from[1], to[1], t),
];
export const outlineBetween = (from: HandOutline, to: HandOutline, t: number): HandOutline =>
  from.map((point, at) => pointBetween(point, to[at]!, t));

const tenth = (value: number) => Math.round(value * 10) / 10;
/** The closed curve through the points, as SVG path data. */
export function outlinePath(outline: HandOutline): string {
  const at = (index: number) => outline.at(index % outline.length)!;
  let path = `M${tenth(at(0)[0])} ${tenth(at(0)[1])}`;
  for (let index = 0; index < outline.length; index++) {
    const [before, from, to, after] = [at(index - 1), at(index), at(index + 1), at(index + 2)];
    path += `C${tenth(from[0] + (to[0] - before[0]) / 6)} ${tenth(from[1] + (to[1] - before[1]) / 6)} ${tenth(to[0] - (after[0] - from[0]) / 6)} ${tenth(to[1] - (after[1] - from[1]) / 6)} ${tenth(to[0])} ${tenth(to[1])}`;
  }
  return `${path}Z`;
}

/** How many points tell how far apart two outlines are: a quarter of them is enough. */
const SAMPLE = 4;
/**
 * `to`, started at the point that keeps each one closest to where it comes from. Without it the hand
 * twists as it changes. Both are compared from their tips, which do not move.
 */
export function untwisted(
  from: HandOutline,
  fromTip: HandPoint,
  to: HandOutline,
  toTip: HandPoint,
): HandOutline {
  const count = from.length;
  let best = 0;
  let least = Number.POSITIVE_INFINITY;
  for (let shift = 0; shift < count; shift++) {
    let total = 0;
    for (let index = 0; index < count; index += SAMPLE) {
      const [x, y] = from[index]!;
      const [toX, toY] = to[(index + shift) % count]!;
      total += (x - fromTip[0] - toX + toTip[0]) ** 2 + (y - fromTip[1] - toY + toTip[1]) ** 2;
    }
    if (total < least) [least, best] = [total, shift];
  }
  return from.map((_, index) => to[(index + best) % count]!);
}

/** The opacity of folds, pen and keyboard while the hand changes: gone, then those of the next. */
export const detailsAt = (t: number) =>
  t < 0.3
    ? { next: false, opacity: 1 - t / 0.3 }
    : { next: true, opacity: clamped((t - 0.45) / 0.45) };
const clamped = (value: number) => Math.min(1, Math.max(0, value));

const FINGERS = [1, 0, 2, 1, 2, 0];
let typing: ReadonlyArray<HandOutline> | null = null;
const typingWith = (letter: number) => {
  typing ??= HAND_TYPING.map((outline) => untwisted(HAND_AT_REST, [0, 0], outline, [0, 0]));
  return typing[FINGERS[letter % FINGERS.length]!]!;
};
export const typingMs = (letters: number) => letters * LETTER_MS + 55;
/** The hand `ms` after it began to type: a finger goes down, its key too, and both come back up. */
export function typedAt(
  ms: number,
  letters: number,
): { readonly outline: HandOutline; readonly key: number | null } {
  const letter = Math.min(letters - 1, Math.floor(ms / LETTER_MS));
  const at = ms - letter * LETTER_MS;
  const lifted = (which: number, since: number) =>
    outlineBetween(typingWith(which), HAND_AT_REST, clamped((since - 85) / 75));
  return {
    outline:
      at < 50
        ? outlineBetween(
            // The next finger starts before the last one is back up.
            letter === 0 ? HAND_AT_REST : lifted(letter - 1, LETTER_MS),
            typingWith(letter),
            at / 50,
          )
        : lifted(letter, at),
    key: at < 95 ? FINGERS[letter % FINGERS.length]! : null,
  };
}
