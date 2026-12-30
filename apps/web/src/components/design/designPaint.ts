/**
 * Fills, strokes and effects as the screen paints them. What this version cannot paint is left out,
 * never replaced by something else.
 */
import type { DesignProps } from "@yunoo/contracts";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";

import { type DesignPoint, type DesignRect, type DesignSize, grown } from "./designView";

type Json = DesignProps[string];
export type DesignSettings = { readonly [key: string]: Json };

export const isSettings = (value: Json | undefined): value is DesignSettings =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface DesignEntry {
  readonly id: string;
  readonly order: string;
  readonly isHidden: boolean;
  readonly opacity: number;
  readonly settings: DesignSettings;
}

/** The entries of a list, from back to front, with the hidden ones and those of a kind unknown here. */
export const entriesOf = (list: Json | undefined): ReadonlyArray<DesignEntry> =>
  isSettings(list)
    ? Object.entries(list)
        .flatMap(([id, settings]) => {
          if (!isSettings(settings) || typeof settings.order !== "string") return [];
          const { order, hidden, opacity } = settings;
          const share = typeof opacity === "number" ? opacity : 1;
          return [{ id, order, isHidden: hidden === true, opacity: share, settings }];
        })
        .sort(compareDesignSiblings)
    : [];
const shownIn = (list: Json | undefined) => entriesOf(list).filter(({ isHidden }) => !isHidden);

const numberOr = (value: Json | undefined, other: number) =>
  typeof value === "number" ? value : other;
const px = (length: number) => `${Math.round(length * 1000) / 1000}px`;
const seen = (color: string, opacity: number) =>
  opacity === 1 ? color : `color-mix(in srgb, ${color} ${opacity * 100}%, transparent)`;

export interface DesignStop {
  readonly id: string;
  readonly at: number;
  readonly color: string;
}
/** Its points are shares of the element's box. */
export interface DesignGradient {
  readonly kind: "linear" | "radial";
  readonly from: DesignPoint;
  readonly to: DesignPoint;
  /** From the first to the last along the gradient. */
  readonly stops: ReadonlyArray<DesignStop>;
}

const pointOf = (value: Json | undefined): DesignPoint | null =>
  isSettings(value) && typeof value.x === "number" && typeof value.y === "number"
    ? { x: value.x, y: value.y }
    : null;

/** The gradient of a fill. Null when it is none, or has no color at all. */
export function gradientOf({ kind, from, to, stops }: DesignSettings): DesignGradient | null {
  if ((kind !== "linear" && kind !== "radial") || !isSettings(stops)) return null;
  const [start, end] = [pointOf(from), pointOf(to)];
  if (start === null || end === null) return null;
  const known = Object.entries(stops)
    .flatMap(([id, stop]) =>
      isSettings(stop) && typeof stop.at === "number" && typeof stop.color === "string"
        ? [{ id, at: stop.at, color: stop.color }]
        : [],
    )
    .sort((one, other) => one.at - other.at || (one.id < other.id ? -1 : 1));
  return known.length === 0 ? null : { kind, from: start, to: end, stops: known };
}

/** Where a gradient goes in a box of this size, in units. */
export interface DesignGradientLine {
  readonly from: DesignPoint;
  readonly to: DesignPoint;
  /** A radial gradient is a circle of this radius around `from`. */
  readonly length: number;
}
export function gradientLine({ from, to }: DesignGradient, size: DesignSize): DesignGradientLine {
  const inBox = ({ x, y }: DesignPoint) => ({ x: x * size.width, y: y * size.height });
  const [start, end] = [inBox(from), inBox(to)];
  return { from: start, to: end, length: Math.hypot(end.x - start.x, end.y - start.y) };
}

/** What a gradient without a length, or with one stop, looks like: its last color all over. */
export const flatColorOf = (gradient: DesignGradient, { length }: DesignGradientLine) =>
  length < 0.001 || gradient.stops.length === 1 ? gradient.stops.at(-1)!.color : null;

const flatLayer = (paint: string) => `linear-gradient(${paint}, ${paint})`;

function gradientLayer(gradient: DesignGradient, size: DesignSize, opacity: number): string {
  const line = gradientLine(gradient, size);
  const flat = flatColorOf(gradient, line);
  if (flat !== null) return flatLayer(seen(flat, opacity));
  const { from, to, length } = line;
  const stops = (start: number) =>
    gradient.stops
      .map(({ at, color }) => `${seen(color, opacity)} ${px(start + at * length)}`)
      .join(", ");
  if (gradient.kind === "radial") {
    return `radial-gradient(circle ${px(length)} at ${px(from.x)} ${px(from.y)}, ${stops(0)})`;
  }
  // CSS measures along a line through the middle of the box, which starts where a corner would.
  const across = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  const reach = (Math.abs(across.x) * size.width + Math.abs(across.y) * size.height) / 2;
  const offset =
    (from.x - size.width / 2) * across.x + (from.y - size.height / 2) * across.y + reach;
  const angle = (Math.atan2(across.x, -across.y) * 180) / Math.PI;
  return `linear-gradient(${Math.round(angle * 1000) / 1000}deg, ${stops(offset)})`;
}

/** One fill as a CSS image. Null for an image, and for what this version does not know. */
export function fillLayer({ settings, opacity }: DesignEntry, size: DesignSize): string | null {
  if (settings.kind === "solid") {
    return typeof settings.color === "string" ? flatLayer(seen(settings.color, opacity)) : null;
  }
  const gradient = gradientOf(settings);
  return gradient === null ? null : gradientLayer(gradient, size, opacity);
}

/** The visible fills as one CSS background, the front one first. */
export function boxBackground(fills: Json | undefined, size: DesignSize): string | undefined {
  const layers = shownIn(fills).flatMap((entry) => fillLayer(entry, size) ?? []);
  return layers.length === 0 ? undefined : layers.toReversed().join(", ");
}

export type DesignPaint =
  | { readonly id: string; readonly color: string }
  | {
      readonly id: string;
      readonly gradient: DesignGradient;
      readonly line: DesignGradientLine;
      /** With the opacity of the fill in each color. */
      readonly stops: ReadonlyArray<DesignStop>;
    };
/** The visible fills from back to front, for what is drawn as a shape. */
export const shapePaints = (
  fills: Json | undefined,
  size: DesignSize,
): ReadonlyArray<DesignPaint> =>
  shownIn(fills).flatMap(({ id, settings, opacity }): ReadonlyArray<DesignPaint> => {
    if (settings.kind === "solid") {
      return typeof settings.color === "string"
        ? [{ id, color: seen(settings.color, opacity) }]
        : [];
    }
    const gradient = gradientOf(settings);
    if (gradient === null) return [];
    const line = gradientLine(gradient, size);
    const flat = flatColorOf(gradient, line);
    if (flat !== null) return [{ id, color: seen(flat, opacity) }];
    const stops = gradient.stops.map((stop) => ({ ...stop, color: seen(stop.color, opacity) }));
    return [{ id, gradient, line, stops }];
  });

/**
 * How the letters of a text are painted: with one color, or, when one color cannot say it, with
 * `background` behind letters that are cut out of it. A text without any fill is black; one whose
 * fills are all hidden is not seen.
 */
export function letterPaint(
  fills: Json | undefined,
  size: DesignSize,
): { readonly color: string; readonly background?: string } {
  const paints = shapePaints(fills, size);
  if (paints.length === 0) {
    return { color: entriesOf(fills).length === 0 ? "#000000" : "transparent" };
  }
  const front = paints.at(-1)!;
  const color = "color" in front ? front.color : front.stops[0]!.color;
  return paints.length === 1 && "color" in front
    ? { color }
    : { color, background: boxBackground(fills, size)! };
}

export type DesignStrokeStyle = "solid" | "dashed" | "dotted";
export type DesignStrokeAlign = "center" | "inside" | "outside";
export interface DesignStroke {
  readonly id: string;
  readonly paint: string;
  readonly width: number;
  readonly style: DesignStrokeStyle;
  readonly align: DesignStrokeAlign;
}
export const strokeStyleOf = ({ style }: DesignSettings): DesignStrokeStyle =>
  style === "dashed" || style === "dotted" ? style : "solid";
export const strokeAlignOf = ({ align }: DesignSettings): DesignStrokeAlign =>
  align === "inside" || align === "outside" ? align : "center";
/** From back to front. */
export const strokesOf = (strokes: Json | undefined): ReadonlyArray<DesignStroke> =>
  shownIn(strokes).flatMap(({ id, opacity, settings }) => {
    const { color, width } = settings;
    return typeof color !== "string" || typeof width !== "number" || width === 0
      ? []
      : [
          {
            id,
            paint: seen(color, opacity),
            width,
            style: strokeStyleOf(settings),
            align: strokeAlignOf(settings),
          },
        ];
  });

const CORNERS = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;
export type DesignCorner = (typeof CORNERS)[number];
export const DESIGN_CORNERS: ReadonlyArray<DesignCorner> = CORNERS;
export const cornerRadii = (corners: Json | undefined): Readonly<Record<DesignCorner, number>> => {
  const of = (corner: DesignCorner) => (isSettings(corners) ? numberOr(corners[corner], 0) : 0);
  return {
    topLeft: of("topLeft"),
    topRight: of("topRight"),
    bottomRight: of("bottomRight"),
    bottomLeft: of("bottomLeft"),
  };
};
export const borderRadius = (corners: Json | undefined): string | undefined => {
  const radii = cornerRadii(corners);
  return CORNERS.some((corner) => radii[corner] > 0)
    ? CORNERS.map((corner) => px(radii[corner])).join(" ")
    : undefined;
};

/** The edge of a box with round corners, `out` units outside it: a stroke is centered on that. */
export function boxPath({ width, height }: DesignSize, corners: Json | undefined, out: number) {
  const radii = cornerRadii(corners);
  const { topLeft, topRight, bottomRight, bottomLeft } = radii;
  // As CSS does: corners that do not fit on a side all shrink together.
  const share = Math.min(
    1,
    ...[
      [width, topLeft + topRight],
      [width, bottomLeft + bottomRight],
      [height, topLeft + bottomLeft],
      [height, topRight + bottomRight],
    ].map(([side, taken]) => (taken! > 0 ? side! / taken! : 1)),
  );
  const [a, b, c, d] = CORNERS.map((corner) =>
    radii[corner] === 0 ? 0 : Math.max(0, radii[corner] * share + out),
  ) as [number, number, number, number];
  // A stroke wider than the box, held inside it, has its middle where the sides meet.
  const [left, right] = out < -width / 2 ? [width / 2, width / 2] : [-out, width + out];
  const [top, bottom] = out < -height / 2 ? [height / 2, height / 2] : [-out, height + out];
  const arc = (radius: number, x: number, y: number) =>
    radius === 0 ? "" : `A${radius},${radius} 0 0 1 ${x},${y}`;
  return [
    `M${left + a},${top}`,
    `L${right - b},${top}${arc(b, right, top + b)}`,
    `L${right},${bottom - c}${arc(c, right - c, bottom)}`,
    `L${left + d},${bottom}${arc(d, left, bottom - d)}`,
    `L${left},${top + a}${arc(a, left + a, top)}Z`,
  ].join("");
}
export function ellipsePath({ width, height }: DesignSize, out: number) {
  const [across, down] = [Math.max(0, width / 2 + out), Math.max(0, height / 2 + out)];
  const [left, right, y] = [width / 2 - across, width / 2 + across, height / 2];
  const half = (x: number) => `A${across},${down} 0 0 1 ${x},${y}`;
  return `M${left},${y}${half(right)}${half(left)}Z`;
}
export const outsideOf = ({ width, align }: DesignStroke) =>
  align === "center" ? 0 : align === "outside" ? width / 2 : -width / 2;

/** In widths of the stroke. Dots are round caps on dashes without a length. */
const DASHES = { solid: undefined, dashed: [3, 2], dotted: [0, 2] } as const;
export const dashOf = ({ style, width }: DesignStroke) => ({
  strokeDasharray: DASHES[style]?.map((share) => share * width).join(" "),
  strokeLinecap: style === "dotted" ? ("round" as const) : undefined,
});

export type DesignEffect =
  | {
      readonly kind: "shadow" | "inner-shadow";
      readonly x: number;
      readonly y: number;
      readonly blur: number;
      readonly spread: number;
      readonly color: string;
    }
  | { readonly kind: "blur" | "background-blur"; readonly radius: number };

export function effectOf(settings: DesignSettings): DesignEffect | null {
  const { kind, x, y, blur, spread, color, radius } = settings;
  if (kind === "shadow" || kind === "inner-shadow") {
    return typeof color === "string"
      ? {
          kind,
          x: numberOr(x, 0),
          y: numberOr(y, 0),
          blur: numberOr(blur, 0),
          spread: numberOr(spread, 0),
          color,
        }
      : null;
  }
  return (kind === "blur" || kind === "background-blur") && typeof radius === "number"
    ? { kind, radius }
    : null;
}
/** The visible effects, from back to front. */
const effectsOf = (effects: Json | undefined) =>
  shownIn(effects).flatMap(({ settings }) => effectOf(settings) ?? []);

/** What is drawn as a box in CSS. The others are shapes of their own, or letters. */
export const isDesignBox = (type: string) =>
  type === "frame" || type === "rectangle" || type === "ellipse";

export interface DesignEffectStyle {
  readonly boxShadow?: string;
  readonly filter?: string;
  /** Behind the element, and cut as it is. */
  readonly backdropFilter?: string;
}
/**
 * A box has a shadow of its own in CSS. The shadow of anything else follows what is drawn, and CSS
 * then has no spread and none inside: they are not painted.
 */
export function effectStyle(type: string, effects: Json | undefined): DesignEffectStyle {
  const known = effectsOf(effects);
  if (known.length === 0) return {};
  const blurOf = (kind: "blur" | "background-blur") =>
    known.reduce((sum, effect) => (effect.kind === kind ? sum + effect.radius : sum), 0);
  const [blur, behind] = [blurOf("blur"), blurOf("background-blur")];
  const isBox = isDesignBox(type);
  // The front one first.
  const shadows = known.toReversed().flatMap((effect) => {
    if (effect.kind !== "shadow" && effect.kind !== "inner-shadow") return [];
    const { kind, x, y, spread, color } = effect;
    if (isBox) {
      const inset = kind === "inner-shadow" ? "inset " : "";
      return [`${inset}${px(x)} ${px(y)} ${px(effect.blur)} ${px(spread)} ${color}`];
    }
    // The same blur as a box's shadow: here CSS asks for half of it.
    return kind === "shadow"
      ? [`drop-shadow(${px(x)} ${px(y)} ${px(effect.blur / 2)} ${color})`]
      : [];
  });
  const filters = [...(isBox ? [] : shadows), ...(blur > 0 ? [`blur(${px(blur)})`] : [])];
  return {
    ...(isBox && shadows.length > 0 && { boxShadow: shadows.join(", ") }),
    ...(filters.length > 0 && { filter: filters.join(" ") }),
    ...(behind > 0 && paintsBehind(type) && { backdropFilter: `blur(${px(behind)})` }),
  };
}
/** Whether an element of this type has an inside to see through. */
export const paintsBehind = (type: string) =>
  isDesignBox(type) || type === "polygon" || type === "star" || type === "path";

/** All that strokes and effects may paint around `rect`, itself what the element covers. */
export function inkAround(type: string, { strokes, effects }: DesignProps, rect: DesignRect) {
  let out = 0;
  for (const { width, align } of strokes === undefined ? [] : strokesOf(strokes)) {
    // The corners of a free shape, and the head of an arrow, go past half its width.
    const share = !isDesignBox(type) ? 2 : align === "outside" ? 1 : align === "center" ? 0.5 : 0;
    out = Math.max(out, width * share);
  }
  let [left, top, right, bottom] = [out, out, out, out];
  let blur = 0;
  for (const effect of effects === undefined ? [] : effectsOf(effects)) {
    if (effect.kind === "blur") blur += 3 * effect.radius;
    if (effect.kind !== "shadow") continue;
    const reach = out + effect.blur + Math.max(0, effect.spread);
    left = Math.max(left, reach - effect.x);
    right = Math.max(right, reach + effect.x);
    top = Math.max(top, reach - effect.y);
    bottom = Math.max(bottom, reach + effect.y);
  }
  if (left + right + top + bottom + blur === 0) return rect;
  const { x, y, width, height } = rect;
  return grown(
    { x: x - left, y: y - top, width: width + left + right, height: height + top + bottom },
    blur,
    blur,
  );
}

/** How an element mixes with what is behind it, in the order the panel lists them. */
export const DESIGN_BLENDS = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
] as const;
export type DesignBlend = (typeof DESIGN_BLENDS)[number];
export const blendOf = ({ blend }: DesignProps): DesignBlend =>
  DESIGN_BLENDS.find((each) => each === blend) ?? "normal";
