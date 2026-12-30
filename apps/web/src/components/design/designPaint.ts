/**
 * Fills, strokes and effects as the screen paints them. What this version cannot paint is left out,
 * never replaced by something else.
 */
import type { DesignProps } from "@yunoo/contracts";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";

import { type DesignPoint, type DesignRect, type DesignSize, grown } from "./designView";
import { type DesignImageFit, fitOf } from "./images/imageLayout";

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
export const shownEntries = (list: Json | undefined) =>
  entriesOf(list).filter(({ isHidden }) => !isHidden);

const numberOr = (value: Json | undefined, other: number) =>
  typeof value === "number" ? value : other;
const px = (length: number) => `${Math.round(length * 1000) / 1000}px`;
/** Draws nothing at all. */
export const isClear = (color: string, opacity: number) =>
  opacity <= 0 || /^#([0-9a-f]{3}0|[0-9a-f]{6}00)$/i.test(color);

const bytesOf = (color: string) =>
  [1, 3, 5, 7].map((at) =>
    at < color.length ? Number.parseInt(color.slice(at, at + 2), 16) : 255,
  );
const hexOf = (bytes: ReadonlyArray<number>) =>
  bytes.map((byte) => Math.round(byte).toString(16).padStart(2, "0")).join("");

/** How much a color lets through by itself, from its last two digits. */
export const alphaOf = (color: string) => bytesOf(color)[3]! / 255;
/** Six digits, and two more only for a color one can see through. */
export const withAlpha = (color: string, alpha: number) =>
  color.slice(0, 7).toLowerCase() + (alpha >= 1 ? "" : hexOf([alpha * 255]));

/**
 * A color and its opacity as one CSS value. In digits: between colors made by `color-mix`, a gradient
 * takes another way than between these.
 */
export const seen = (color: string, opacity: number) =>
  opacity === 1 ? color : withAlpha(color, alphaOf(color) * opacity);

export interface DesignStop {
  readonly id: string;
  readonly at: number;
  readonly color: string;
  /** The saved color it follows. */
  readonly colorId?: string;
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
        ? [
            {
              id,
              at: stop.at,
              color: stop.color,
              ...(typeof stop.colorId === "string" && { colorId: stop.colorId }),
            },
          ]
        : [],
    )
    .sort((one, other) => one.at - other.at || (one.id < other.id ? -1 : 1));
  return known.length === 0 ? null : { kind, from: start, to: end, stops: known };
}

/** The color of a gradient at a share of its length. As CSS does, a clear color gives no tint. */
export function colorAt(stops: ReadonlyArray<DesignStop>, at: number): string {
  const after = stops.findIndex((stop) => stop.at >= at);
  if (after === -1) return stops.at(-1)!.color;
  if (after === 0) return stops[0]!.color;
  const [start, end] = [stops[after - 1]!, stops[after]!];
  const share = end.at === start.at ? 1 : (at - start.at) / (end.at - start.at);
  const [one, other] = [bytesOf(start.color), bytesOf(end.color)];
  const [from, to] = [one[3]! * (1 - share), other[3]! * share];
  const alpha = from + to;
  if (alpha === 0) return start.color;
  const mixed = [0, 1, 2].map((part) => (one[part]! * from + other[part]! * to) / alpha);
  return withAlpha(`#${hexOf(mixed)}`, alpha / 255);
}

/** Between two colors that let through more or less, an SVG goes another way than CSS. */
const STEPS = 8;
/** The stops that make an SVG gradient the one CSS paints. */
export const svgStops = ({ stops }: DesignGradient): ReadonlyArray<DesignStop> =>
  stops.flatMap((stop, index) => {
    const before = stops[index - 1];
    if (before === undefined || alphaOf(before.color) === alphaOf(stop.color)) return [stop];
    const between = Array.from({ length: STEPS - 1 }, (_, step) => {
      const at = before.at + ((stop.at - before.at) * (step + 1)) / STEPS;
      return { id: `${stop.id}-${step}`, at, color: colorAt(stops, at) };
    });
    return [...between, stop];
  });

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
const flatColorOf = (gradient: DesignGradient, { length }: DesignGradientLine) =>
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

/** Whether a visible fill is an image, which `boxBackground` leaves out. */
export const hasImageFill = (fills: Json | undefined) =>
  shownEntries(fills).some(
    ({ settings }) => settings.kind === "image" && typeof settings.asset === "string",
  );

/** The visible fills as one CSS background, the front one first. */
export function boxBackground(fills: Json | undefined, size: DesignSize): string | undefined {
  const layers = shownEntries(fills).flatMap((entry) => fillLayer(entry, size) ?? []);
  return layers.length === 0 ? undefined : layers.toReversed().join(", ");
}

export interface DesignFlatPaint {
  readonly id: string;
  readonly color: string;
  readonly opacity: number;
}
export interface DesignGradientPaint {
  readonly id: string;
  readonly gradient: DesignGradient;
  readonly line: DesignGradientLine;
  readonly opacity: number;
}
/** `image` names a file that is kept beside the design. */
export interface DesignImagePaint {
  readonly id: string;
  readonly image: string;
  readonly fit: DesignImageFit;
  readonly opacity: number;
}
/** What letters are painted with too. */
export type DesignColorPaint = DesignFlatPaint | DesignGradientPaint;
export type DesignPaint = DesignColorPaint | DesignImagePaint;
/** The fills that leave something to see, from back to front, for what is drawn as a shape. */
export const shapePaints = (
  fills: Json | undefined,
  size: DesignSize,
): ReadonlyArray<DesignPaint> =>
  shownEntries(fills).flatMap(({ id, settings, opacity }): ReadonlyArray<DesignPaint> => {
    const flatPaint = (color: string) => (isClear(color, opacity) ? [] : [{ id, color, opacity }]);
    if (settings.kind === "solid") {
      return typeof settings.color === "string" ? flatPaint(settings.color) : [];
    }
    if (settings.kind === "image") {
      const { asset, fit } = settings;
      return typeof asset === "string" && opacity > 0
        ? [{ id, image: asset, fit: fitOf(fit), opacity }]
        : [];
    }
    const gradient = gradientOf(settings);
    if (gradient === null) return [];
    const line = gradientLine(gradient, size);
    const flat = flatColorOf(gradient, line);
    if (flat !== null) return flatPaint(flat);
    return gradient.stops.every(({ color }) => isClear(color, opacity))
      ? []
      : [{ id, gradient, line, opacity }];
  });

/** What the letters of a text are painted with, from back to front: black without any fill. */
export const letterPaints = (
  fills: Json | undefined,
  size: DesignSize,
): ReadonlyArray<DesignColorPaint> =>
  entriesOf(fills).length === 0
    ? [{ id: "base", color: "#000000", opacity: 1 }]
    : shapePaints(fills, size).flatMap((paint) => ("image" in paint ? [] : [paint]));

/**
 * How the letters of a text are painted: with one color, or, when one color cannot say it, with
 * `background` behind letters that are cut out of it. A text without any fill is black; one whose
 * fills are all hidden is not seen.
 */
export function letterPaint(
  fills: Json | undefined,
  size: DesignSize,
): { readonly color: string; readonly background?: string } {
  const paints = letterPaints(fills, size);
  const front = paints.at(-1);
  if (front === undefined) return { color: "transparent" };
  const color = seen(
    "color" in front ? front.color : front.gradient.stops[0]!.color,
    front.opacity,
  );
  return paints.length === 1 && "color" in front
    ? { color }
    : { color, background: boxBackground(fills, size)! };
}

export type DesignStrokeStyle = "solid" | "dashed" | "dotted";
export type DesignStrokeAlign = "center" | "inside" | "outside";
export interface DesignStroke {
  readonly id: string;
  readonly color: string;
  readonly opacity: number;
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
  shownEntries(strokes).flatMap(({ id, opacity, settings }) => {
    const { color, width } = settings;
    return typeof color !== "string" ||
      typeof width !== "number" ||
      width === 0 ||
      isClear(color, opacity)
      ? []
      : [
          {
            id,
            color,
            opacity,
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

/** From the top left one, clockwise. As CSS does, those that do not fit on a side shrink together. */
export function fittedRadii({ width, height }: DesignSize, corners: Json | undefined) {
  const radii = cornerRadii(corners);
  const { topLeft, topRight, bottomRight, bottomLeft } = radii;
  const share = Math.min(
    1,
    ...[
      [width, topLeft + topRight],
      [width, bottomLeft + bottomRight],
      [height, topLeft + bottomLeft],
      [height, topRight + bottomRight],
    ].map(([side, taken]) => (taken! > 0 ? side! / taken! : 1)),
  );
  return CORNERS.map((corner) => radii[corner] * share) as [number, number, number, number];
}

/** The edge of a box with round corners, `out` units outside it: a stroke is centered on that. */
export function boxPath(size: DesignSize, corners: Json | undefined, out: number) {
  const { width, height } = size;
  const [a, b, c, d] = fittedRadii(size, corners).map((radius) =>
    radius === 0 ? 0 : Math.max(0, radius + out),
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
function ellipsePath({ width, height }: DesignSize, out: number) {
  const [across, down] = [Math.max(0, width / 2 + out), Math.max(0, height / 2 + out)];
  const [left, right, y] = [width / 2 - across, width / 2 + across, height / 2];
  const half = (x: number) => `A${across},${down} 0 0 1 ${x},${y}`;
  return `M${left},${y}${half(right)}${half(left)}Z`;
}
/** The edge of whatever CSS draws as a box, `out` units outside it. */
export const boxEdge = (type: string, size: DesignSize, corners: Json | undefined, out = 0) =>
  type === "ellipse" ? ellipsePath(size, out) : boxPath(size, corners, out);
/** How far from the edge the middle of a stroke is. */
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
export const effectsOf = (effects: Json | undefined) =>
  shownEntries(effects).flatMap(({ id, settings }) => {
    const effect = effectOf(settings);
    return effect === null ? [] : [{ id, ...effect }];
  });

export type DesignShadow = Extract<DesignEffect, { readonly color: string }> & {
  readonly id: string;
};
/**
 * Around anything but a box, each shadow costs a pass over all it may cover, at every zoom: past
 * these, a page takes seconds to draw. One alone is cheap, however large its blur.
 */
const MOST_CAST = 4;
const MOST_CAST_BLUR = 100;
/** The shadows painted around what is no box, the front one first. The panel tells of the others. */
export function castShadows(effects: Json | undefined): ReadonlyArray<DesignShadow> {
  const shadows = effectsOf(effects)
    .toReversed()
    .flatMap((effect) => (effect.kind === "shadow" && !isClear(effect.color, 1) ? [effect] : []));
  let blur = 0;
  const past = shadows.findIndex((shadow, index) => {
    blur += shadow.blur;
    return index > 0 && (index === MOST_CAST || blur > MOST_CAST_BLUR);
  });
  return past === -1 ? shadows : shadows.slice(0, past);
}
/** As an `feColorMatrix`: all that is drawn becomes this color, as see-through as it was. */
export const tintOf = (color: string) => {
  const [red, green, blue, alpha] = bytesOf(color).map((byte) => byte / 255);
  return `0 0 0 0 ${red} 0 0 0 0 ${green} 0 0 0 0 ${blue} 0 0 0 ${alpha} 0`;
};

/** What is drawn as a box in CSS. The others are shapes of their own, or letters. */
export const isDesignBox = (type: string) =>
  type === "frame" || type === "rectangle" || type === "ellipse";

/** The shadows of a box, the front one first. */
const shadowsAsCss = (effects: ReadonlyArray<DesignEffect>) =>
  effects.toReversed().flatMap((effect) => {
    if (effect.kind !== "shadow" && effect.kind !== "inner-shadow") return [];
    const inset = effect.kind === "inner-shadow" ? "inset " : "";
    const lengths = [effect.x, effect.y, effect.blur, effect.spread].map(px).join(" ");
    return [`${inset}${lengths} ${effect.color}`];
  });
/** Those inside a box alone, for a layer over what fills it. */
export const insetShadow = (effects: Json | undefined): string | undefined =>
  shadowsAsCss(effectsOf(effects).filter(({ kind }) => kind === "inner-shadow")).join(", ") ||
  undefined;

export interface DesignEffectStyle {
  readonly boxShadow?: string;
  readonly filter?: string;
  /** Behind the element, and cut as it is. */
  readonly backdropFilter?: string;
}
/**
 * A box has a shadow of its own in CSS. The shadow of anything else follows what is drawn, and CSS
 * then has no spread and none inside: they are not painted. Several of those are one filter, named
 * `castId`: chained in CSS, each would double the work of the one before.
 */
export function effectStyle(
  type: string,
  effects: Json | undefined,
  castId: string,
): DesignEffectStyle {
  const known = effectsOf(effects);
  if (known.length === 0) return {};
  const blurOf = (kind: "blur" | "background-blur") =>
    known.reduce((sum, effect) => (effect.kind === kind ? sum + effect.radius : sum), 0);
  const [blur, behind] = [blurOf("blur"), blurOf("background-blur")];
  const isBox = isDesignBox(type);
  const boxShadows = isBox ? shadowsAsCss(known) : [];
  const cast = isBox ? [] : castShadows(effects);
  const filters = [
    ...(cast.length > 1
      ? [`url("#${castId}")`]
      : // The same blur as a box's shadow: here CSS asks for half of it.
        cast.map(
          (one) => `drop-shadow(${px(one.x)} ${px(one.y)} ${px(one.blur / 2)} ${one.color})`,
        )),
    ...(blur > 0 ? [`blur(${px(blur)})`] : []),
  ];
  return {
    ...(boxShadows.length > 0 && { boxShadow: boxShadows.join(", ") }),
    ...(filters.length > 0 && { filter: filters.join(" ") }),
    ...(behind > 0 && paintsBehind(type) && { backdropFilter: `blur(${px(behind)})` }),
  };
}
/** Whether an element of this type has an inside to see through. */
export const paintsBehind = (type: string) =>
  isDesignBox(type) || type === "polygon" || type === "star" || type === "path";

/** Past three deviations of its Gaussian, a blur leaves nothing to see. */
const reachOfShadow = ({ blur, spread }: { readonly blur: number; readonly spread: number }) =>
  1.5 * blur + spread;
const reachOfBlur = (effects: ReadonlyArray<DesignEffect>) =>
  effects.reduce((sum, effect) => (effect.kind === "blur" ? sum + 3 * effect.radius : sum), 0);

/** What effects paint: the shadows of `shape`, then all of it with what else is `drawn`, blurred. */
export function effectsAround(
  { type, props }: { readonly type: string; readonly props: DesignProps },
  shape: ReadonlyArray<DesignRect>,
  drawn: ReadonlyArray<DesignRect>,
): ReadonlyArray<DesignRect> {
  const effects = effectsOf(props.effects);
  const cast = isDesignBox(type)
    ? effects.flatMap((effect) =>
        effect.kind === "shadow" && !isClear(effect.color, 1) ? [effect] : [],
      )
    : castShadows(props.effects).map((shadow) => ({ ...shadow, spread: 0 }));
  const shadows = cast.flatMap((shadow) => {
    const by = reachOfShadow(shadow);
    return shape.map((rect) =>
      grown({ ...rect, x: rect.x + shadow.x, y: rect.y + shadow.y }, by, by),
    );
  });
  const blur = reachOfBlur(effects);
  return [...drawn, ...shadows].map((rect) => (blur === 0 ? rect : grown(rect, blur, blur)));
}
/** How far the effects of an element take what it holds. */
export function effectReach(type: string, { effects }: DesignProps): number {
  const cast = isDesignBox(type) ? [] : castShadows(effects);
  return (
    reachOfBlur(effectsOf(effects)) +
    Math.max(0, ...cast.map(({ x, y, blur }) => 1.5 * blur + Math.hypot(x, y)))
  );
}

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
    const reach = Math.max(0, out + reachOfShadow(effect));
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
