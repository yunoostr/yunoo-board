/**
 * Order keys of a design's elements: a new one always fits between two others. A key is a whole
 * number that starts with its own length (`a` to `z` up from zero, `Z` to `A` down), then a fraction.
 */
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const LAST = DIGITS.length - 1;
const SMALLEST = `A${"0".repeat(26)}`;
const digit = (value: number) => DIGITS.charAt(value);

export interface DesignSibling {
  readonly id: string;
  readonly order: string;
}

/** Two elements placed at the same spot at once can hold the same key: their ids decide. */
export const compareDesignSiblings = (left: DesignSibling, right: DesignSibling): number =>
  left.order < right.order
    ? -1
    : left.order > right.order
      ? 1
      : left.id < right.id
        ? -1
        : left.id > right.id
          ? 1
          : 0;

const wholeLength = (key: string) => {
  const head = key.charCodeAt(0);
  if (head >= 97 && head <= 122) return head - 97 + 2;
  if (head >= 65 && head <= 90) return 90 - head + 2;
  return null;
};

/** Whether a key is one of these, so others can be made next to it. The server takes no other. */
export const isDesignOrderKey = (key: string): boolean => {
  const length = wholeLength(key);
  return (
    length !== null &&
    /^[A-Za-z0-9]+$/.test(key) &&
    (key.length === length || (key.length > length && !key.endsWith("0"))) &&
    key !== SMALLEST
  );
};

const step = (whole: string, by: 1 | -1): string | null => {
  const digits = whole.slice(1).split("");
  for (let index = digits.length - 1; index >= 0; index--) {
    const value = DIGITS.indexOf(digits[index]!) + by;
    if (value >= 0 && value <= LAST) {
      digits[index] = digit(value);
      return whole.charAt(0) + digits.join("");
    }
    digits[index] = digit(by === 1 ? 0 : LAST);
  }
  // Every digit wrapped: the number takes one more digit, or one less towards zero.
  const head = whole.charAt(0);
  if (by === 1) {
    if (head === "Z") return `a${digit(0)}`;
    if (head === "z") return null;
    const next = String.fromCharCode(head.charCodeAt(0) + 1);
    if (next > "a") digits.push(digit(0));
    else digits.pop();
    return next + digits.join("");
  }
  if (head === "a") return `Z${digit(LAST)}`;
  if (head === "A") return null;
  const next = String.fromCharCode(head.charCodeAt(0) - 1);
  if (next < "Z") digits.push(digit(LAST));
  else digits.pop();
  return next + digits.join("");
};

/** A fraction strictly between two, `null` for no upper bound. Neither ends with a zero. */
const fractionBetween = (lower: string, upper: string | null): string => {
  let shared = "";
  let low = lower;
  let high = upper;
  while (true) {
    const from = low === "" ? 0 : DIGITS.indexOf(low.charAt(0));
    // An upper bound that runs out leaves no room under it: only keys of another kind do that.
    const to = high === null || high === "" ? DIGITS.length : DIGITS.indexOf(high.charAt(0));
    if (to - from > 1) return shared + digit(Math.round((from + to) / 2));
    shared += digit(from);
    // One apart: anything after the lower digit is under the upper bound.
    high = to === from && high !== null ? high.slice(1) : null;
    low = low.slice(1);
  }
};

const keyBetween = (lower: string | null, upper: string | null): string | null => {
  if (lower === null) {
    if (upper === null) return `a${digit(0)}`;
    const whole = upper.slice(0, wholeLength(upper)!);
    if (whole === SMALLEST) return whole + fractionBetween("", upper.slice(whole.length));
    return whole < upper ? whole : step(whole, -1);
  }
  const whole = lower.slice(0, wholeLength(lower)!);
  const fraction = lower.slice(whole.length);
  const next = step(whole, 1);
  if (upper === null) return next ?? whole + fractionBetween(fraction, null);
  const upperWhole = upper.slice(0, wholeLength(upper)!);
  if (whole === upperWhole) {
    return whole + fractionBetween(fraction, upper.slice(upperWhole.length));
  }
  return next !== null && next < upper ? next : whole + fractionBetween(fraction, null);
};

/**
 * The keys that put `count` new elements at `index` among `siblings`, which are sorted. `moved` are
 * the siblings that need a new key too: those that share one key around that spot, which leaves no
 * room between them. All of them when a key next to it is not one of these, such as the "1", "2" a
 * bot may give the fills of an element: nothing is sure to fit beside it.
 */
export function placeDesignElements(
  siblings: ReadonlyArray<DesignSibling>,
  index: number,
  count = 1,
): { readonly orders: ReadonlyArray<string>; readonly moved: ReadonlyArray<DesignSibling> } {
  const lower = siblings[index - 1]?.order ?? null;
  let end = index;
  while (end < siblings.length && siblings[end]!.order === lower) end++;
  const upper = siblings[end]?.order ?? null;
  if ([lower, upper].some((key) => key !== null && !isDesignOrderKey(key))) {
    const { orders } = placeDesignElements([], 0, siblings.length + count);
    return {
      orders: orders.slice(index, index + count),
      moved: siblings.map(({ id }, at) => ({ id, order: orders[at < index ? at : at + count]! })),
    };
  }
  const keys: Array<string> = [];
  for (let made = 0; made < count + end - index; made++) {
    const key = keyBetween(keys.at(-1) ?? lower, upper);
    // Only past 62^26 elements at one end.
    if (key === null) throw new Error("No order key is left here.");
    keys.push(key);
  }
  return {
    orders: keys.slice(0, count),
    moved: siblings.slice(index, end).map(({ id }, at) => ({ id, order: keys[count + at]! })),
  };
}
