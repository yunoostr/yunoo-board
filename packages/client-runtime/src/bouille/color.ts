/** Colour arithmetic on `#rrggbb` strings, for the shades a drawing derives from a bot's colour. */

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

const toHex = (values: ReadonlyArray<number>) =>
  `#${values.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

export const desaturate = (hex: string, amount: number) => {
  const c = channels(hex);
  const grey = c[0]! * 0.3 + c[1]! * 0.59 + c[2]! * 0.11;
  return toHex(c.map((v) => v + (grey - v) * amount));
};

export const blend = (from: string, to: string, amount: number) => {
  const target = channels(to);
  return toHex(channels(from).map((v, i) => v + (target[i]! - v) * amount));
};

/** Towards black below zero, towards white above. */
export const mix = (hex: string, amount: number) =>
  blend(hex, amount < 0 ? "#000000" : "#ffffff", Math.abs(amount));

/** `color`, or `other` when `color` is too close to `background` to be seen on it. */
export const unlessClose = (background: string, color: string, other: string, distance = 95) => {
  const from = channels(background);
  return Math.hypot(...channels(color).map((v, i) => v - from[i]!)) < distance ? other : color;
};

const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

/**
 * The edge a pale colour needs so it does not melt into a light page: dark enough for a 3:1
 * contrast. Null for a colour that stands out on its own.
 */
export const paleEdge = (hex: string) => {
  if (luminance(hex) < 0.42) return null;
  // The light theme's sidebar, the darkest of the light surfaces.
  const page = 0.87 + 0.05;
  let amount = 0;
  while (page / (luminance(mix(hex, -amount)) + 0.05) < 3 && amount < 0.9) amount += 0.02;
  return mix(hex, -amount);
};
