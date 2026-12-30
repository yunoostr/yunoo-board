/**
 * What the panel changes in the lists of an element. Each change names only the setting it is
 * about, so what someone else did to another one, or to another entry, stays.
 */
import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { placeDesignElements } from "@yunoo/shared/designOrder";

import { randomUUID } from "~/lib/utils";

import {
  type DesignEntry,
  type DesignGradient,
  type DesignSettings,
  type DesignStop,
  entriesOf,
  gradientLine,
  gradientOf,
  isSettings,
} from "../designPaint";
import { runsOf } from "../designText";
import type { DesignSize } from "../designView";

export type DesignListName = "fills" | "strokes" | "effects";

export const patchEntry = (list: DesignListName, id: string, patch: DesignProps): DesignProps => ({
  [list]: { [id]: patch },
});

/** The keys of the entries that make room, next to the one that gets a place. */
const placed = (others: ReadonlyArray<DesignEntry>, index: number) => {
  const { orders, moved } = placeDesignElements(others, index);
  const room = Object.fromEntries(moved.map(({ id, order }) => [id, { order }]));
  return { order: orders[0]!, room };
};

/** A new entry in front of the others. */
export function addEntry(props: DesignProps, list: DesignListName, entry: DesignProps) {
  const entries = entriesOf(props[list]);
  const { order, room } = placed(entries, entries.length);
  return { [list]: { ...room, [randomUUID()]: { order, ...entry } } } satisfies DesignProps;
}

/** Null when it is already at that end. */
export function moveEntry(
  props: DesignProps,
  list: DesignListName,
  id: string,
  way: "forward" | "backward",
): DesignProps | null {
  const entries = entriesOf(props[list]);
  const at = entries.findIndex((entry) => entry.id === id);
  const index = at + (way === "forward" ? 1 : -1);
  if (at === -1 || index < 0 || index >= entries.length) return null;
  const { order, room } = placed(
    entries.filter((entry) => entry.id !== id),
    index,
  );
  return { [list]: { ...room, [id]: { order } } };
}

/** Whether parts of a text have colors of their own. */
export const hasOwnColors = ({ type, props }: DesignElement) =>
  type === "text" && runsOf(props).some(({ settings }) => "color" in settings);

/**
 * The fills the panel lists. A text without any is black, and says so: the entry that says it is in
 * the file only once it is changed.
 */
export const fillsOf = ({ type, props }: DesignElement): ReadonlyArray<DesignEntry> => {
  const fills = entriesOf(props.fills);
  if (type !== "text" || fills.length > 0) return fills;
  const settings = { order: "a0", kind: "solid", color: "#000000" };
  return [{ id: "base", order: "a0", isHidden: false, opacity: 1, settings }];
};

/** A new fill in front of the others, which still show through it. */
export function addFill(element: DesignElement): DesignProps {
  const fills = fillsOf(element);
  const isStored = entriesOf(element.props.fills).length > 0;
  const { order, room } = placed(fills, fills.length);
  const color = fills.length === 0 ? { color: "#d4d4d4" } : { color: "#808080", opacity: 0.5 };
  return {
    fills: {
      ...(isStored ? room : Object.fromEntries(fills.map(({ id, settings }) => [id, settings]))),
      [randomUUID()]: { order, kind: "solid", ...color },
    },
  };
}

/** A change of one fill. Another color of a text is that of all its parts. */
export function patchFill(element: DesignElement, id: string, patch: DesignProps): DesignProps {
  const { props } = element;
  const isStored = isSettings(props.fills) && id in props.fills;
  const settings = fillsOf(element).find((entry) => entry.id === id)?.settings;
  const own =
    "color" in patch && element.type === "text"
      ? runsOf(props).filter((run) => "color" in run.settings)
      : [];
  return {
    ...patchEntry("fills", id, isStored ? patch : { ...settings, ...patch }),
    ...(own.length > 0 && {
      runs: Object.fromEntries(own.map((run) => [run.id, { color: null }])),
    }),
  };
}

export type DesignFillKind = "solid" | DesignGradient["kind"];

const LINES = {
  linear: { from: { x: 0.5, y: 0 }, to: { x: 0.5, y: 1 } },
  radial: { from: { x: 0.5, y: 0.5 }, to: { x: 1, y: 0.5 } },
} as const;

/** What makes a fill another kind, with the colors it had as far as that kind has them. */
export function kindPatch(settings: DesignSettings, kind: DesignFillKind): DesignProps {
  const gradient = gradientOf(settings);
  if (kind === "solid") {
    const color = gradient?.stops[0]?.color ?? "#d4d4d4";
    return { kind, color, from: null, to: null, stops: null };
  }
  if (gradient !== null) return { kind, ...LINES[kind] };
  const color = typeof settings.color === "string" ? settings.color : "#d4d4d4";
  const other = /^#f{6}/i.test(color) ? "#000000" : "#ffffff";
  return {
    kind,
    color: null,
    ...LINES[kind],
    stops: { start: { at: 0, color }, end: { at: 1, color: other } },
  };
}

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

/** The color of a gradient at a share of its length. */
export function colorAt(stops: ReadonlyArray<DesignStop>, at: number): string {
  const after = stops.findIndex((stop) => stop.at >= at);
  if (after === -1) return stops.at(-1)!.color;
  if (after === 0) return stops[0]!.color;
  const [start, end] = [stops[after - 1]!, stops[after]!];
  const share = end.at === start.at ? 1 : (at - start.at) / (end.at - start.at);
  const [one, other] = [bytesOf(start.color), bytesOf(end.color)];
  const [red, green, blue, alpha] = one.map((byte, index) => byte + (other[index]! - byte) * share);
  return withAlpha(`#${hexOf([red!, green!, blue!])}`, alpha! / 255);
}

const share = (value: number) => Math.round(value * 10_000) / 10_000 + 0;

/** The direction a linear gradient goes in, in degrees: 0 to the right, 90 to the bottom. */
export function gradientAngle({ from, to }: DesignGradient, { width, height }: DesignSize) {
  const degrees = (Math.atan2((to.y - from.y) * height, (to.x - from.x) * width) * 180) / Math.PI;
  return Math.round(((degrees + 360) % 360) * 10) / 10;
}
/** A linear gradient in that direction, from one edge of the box to the other. */
export function turnedGradient(degrees: number, { width, height }: DesignSize): DesignProps {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const half = (Math.abs(cos) * width + Math.abs(sin) * height) / 2;
  const end = (way: 1 | -1) => ({
    x: share(width === 0 ? 0.5 : 0.5 + (way * cos * half) / width),
    y: share(height === 0 ? 0.5 : 0.5 + (way * sin * half) / height),
  });
  return { from: end(-1), to: end(1) };
}
/** A radial gradient with another center or radius, which still ends on the same side. */
export function roundedGradient(
  gradient: DesignGradient,
  size: DesignSize,
  change: { readonly x?: number; readonly y?: number; readonly radius?: number },
): DesignProps {
  const { from, to, length } = gradientLine(gradient, size);
  const { x, y, radius } = { x: from.x, y: from.y, radius: length, ...change };
  const [cos, sin] = length === 0 ? [1, 0] : [(to.x - from.x) / length, (to.y - from.y) / length];
  const point = (left: number, top: number) => ({
    x: share(size.width === 0 ? 0.5 : left / size.width),
    y: share(size.height === 0 ? 0.5 : top / size.height),
  });
  return { from: point(x, y), to: point(x + cos * radius, y + sin * radius) };
}

const MOST_COLORS = 12;
/** The colors a file uses, the most used first. How see-through each one is does not count. */
export function colorsIn(elements: Iterable<DesignElement>): ReadonlyArray<string> {
  const counts = new Map<string, number>();
  const count = (value: DesignProps[string]) => {
    if (!isSettings(value)) return;
    for (const [key, inside] of Object.entries(value)) {
      if (key === "color" && typeof inside === "string") {
        const color = inside.slice(0, 7).toLowerCase();
        counts.set(color, (counts.get(color) ?? 0) + 1);
      } else count(inside);
    }
  };
  for (const { props } of elements) {
    for (const list of ["fills", "strokes", "effects", "runs"]) count(props[list] ?? null);
  }
  return [...counts]
    .sort(([, one], [, other]) => other - one)
    .slice(0, MOST_COLORS)
    .map(([color]) => color);
}
