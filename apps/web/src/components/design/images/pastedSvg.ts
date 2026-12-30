/**
 * Turns an SVG into elements of a design. The SVG itself is never shown, kept or put in the page:
 * its text is parsed on the side, where nothing runs or loads, and only the numbers and colors of the
 * shapes known here are read. Everything else is left out, and counted.
 */
import {
  DESIGN_LIMITS,
  DesignElementId,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import {
  type DesignPath,
  designPathFromSvg,
  fittedDesignPath,
  mapDesignPath,
} from "@yunoo/shared/designPath";
import { placeDesignElements } from "@yunoo/shared/designOrder";
import * as Result from "effect/Result";

import { randomUUID } from "~/lib/utils";

import { createAll, type NewDesignElement } from "../designChanges";
import { intoSpace, rounded } from "../designGeometry";
import { isSettings } from "../designPaint";
import { type DesignTree, holderAt, spaceOf } from "../designTree";
import { boundsOf, type DesignPoint, type DesignRect, type DesignSize } from "../designView";

/** One group and its shapes are one change, with room for what has to move aside. */
export const MOST_SHAPES = DESIGN_LIMITS.operations - 50;
/** Of everything in it, shown or not. */
const MOST_ELEMENTS = 20_000;
/** Far more than a drawing of that many shapes. */
export const LONGEST_SVG = 2 * 1024 * 1024;
const FURTHEST = 1_000_000;
const THICKEST = 10_000;
/** From one gradient to the one it is made from. */
const MOST_STEPS = 8;
const XLINK = "http://www.w3.org/1999/xlink";
/** Of what an element says of its look: a longer one is not read. */
const LONGEST_VALUE = 1_000;
const UNREAD = "?";
const LONGEST_DATA = 200_000;
const MOST_DATA = DESIGN_LIMITS.batchBytes * 0.75;
const LONGEST_NAME = 200;
/** Of the one fill and the one stroke that a shape has. */
const FIRST = "a0";

export type SvgProblem = "too-large" | "too-many-shapes" | "damaged" | "empty";
export interface ReadSvg {
  readonly name: string | undefined;
  readonly shapes: ReadonlyArray<{ readonly path: DesignPath; readonly props: DesignProps }>;
  /** How many elements that show are left out, each with all that it holds, or lack something. */
  readonly left: number;
  /** Whether a gradient became the one color that stands for it. */
  readonly wasGradient: boolean;
  /** Whether the ends or corners of a stroke were rounded, where a design has them straight. */
  readonly wasRound: boolean;
}

/** Whether a text is meant as an SVG. What it holds is for `readSvg` to say. */
export const isSvg = (text: string) =>
  /^\s*(?:<\?xml|<!--|<!doctype\s+svg|<svg)/i.test(text) && /<svg[\s/>]/i.test(text);

/** As in SVG: a, b, c, d, e, f. */
type Matrix = readonly [number, number, number, number, number, number];
const UNMOVED: Matrix = [1, 0, 0, 1, 0, 0];
const after = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [
  a * g + c * h,
  b * g + d * h,
  a * i + c * j,
  b * i + d * j,
  a * k + c * l + e,
  b * k + d * l + f,
];
const at = ([a, b, c, d, e, f]: Matrix, { x, y }: DesignPoint): DesignPoint => ({
  x: a * x + c * y + e,
  y: b * x + d * y + f,
});
// Each digit can be read in one way only, so a long row of them is read once.
const NUMBER = /^\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)(px|%)?\s*$/i;
const numbersIn = (list: string) =>
  list
    .trim()
    .split(/[\s,]+/)
    .map((each) => {
      const [, number, unit] = NUMBER.exec(each) ?? [];
      return number === undefined || unit !== undefined ? Number.NaN : Number(number);
    });

/** The unit that a style writes where an attribute has none. */
const UNITS: Readonly<Record<string, string>> = {
  translate: "px",
  translateX: "px",
  translateY: "px",
  rotate: "deg",
  skewX: "deg",
  skewY: "deg",
};
/** The numbers of a step of a transform, as an attribute writes them. */
function withoutUnits(name: string, list: string): string {
  const unit = UNITS[name];
  if (unit === undefined) return list;
  return list
    .trim()
    .split(/[\s,]+/)
    .map((each) =>
      each.endsWith(unit) ? each.slice(0, -unit.length) : Number(each) === 0 ? "0" : UNREAD,
    )
    .join(" ");
}
function matrixOf(name: string, numbers: ReadonlyArray<number>): Matrix | null {
  const [a = Number.NaN, b, c, d, e, f] = numbers;
  const angle = (a * Math.PI) / 180;
  switch (name) {
    case "matrix":
      return numbers.length === 6 ? [a, b!, c!, d!, e!, f!] : null;
    case "translate":
      return [1, 0, 0, 1, a, b ?? 0];
    case "translateX":
      return [1, 0, 0, 1, a, 0];
    case "translateY":
      return [1, 0, 0, 1, 0, a];
    case "scale":
      return [a, 0, 0, b ?? a, 0, 0];
    case "scaleX":
      return [a, 0, 0, 1, 0, 0];
    case "scaleY":
      return [1, 0, 0, a, 0, 0];
    case "rotate": {
      const [x, y] = [b ?? 0, c ?? 0];
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      return [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y];
    }
    case "skewX":
      return [1, 0, Math.tan(angle), 1, 0, 0];
    case "skewY":
      return [1, Math.tan(angle), 0, 1, 0, 0];
    default:
      return null;
  }
}
/** Null for one that cannot be read: what it moves would be in the wrong place. */
function transformed(transform: string | null, isStyle: boolean): Matrix | null {
  if (transform === null || transform === "none") return UNMOVED;
  const step = /[\s,]*([A-Za-z]+)\s*\(([^()]*)\)/y;
  let whole = UNMOVED;
  let read = 0;
  for (let found = step.exec(transform); found !== null; found = step.exec(transform)) {
    const next = matrixOf(
      found[1]!,
      numbersIn(isStyle ? withoutUnits(found[1]!, found[2]!) : found[2]!),
    );
    if (next === null || !next.every(Number.isFinite)) return null;
    whole = after(whole, next);
    read = step.lastIndex;
  }
  return transform.slice(read).trim() === "" ? whole : null;
}

/** What a shape takes from what holds it. */
const INHERITED = {
  fill: "#000000",
  stroke: "none",
  color: "#000000",
  "stroke-width": "1",
  "stroke-dasharray": "none",
  "stroke-linecap": "butt",
  "stroke-linejoin": "miter",
  "fill-rule": "nonzero",
  "fill-opacity": "1",
  "stroke-opacity": "1",
  visibility: "visible",
};
type Look = Readonly<Record<keyof typeof INHERITED, string>>;
const styleOf = (element: Element): ReadonlyMap<string, string> =>
  new Map(
    (element.getAttribute("style") ?? "").split(";").flatMap((rule) => {
      const colon = rule.indexOf(":");
      const value = rule.slice(colon + 1).replace(/!important\s*$/, "");
      return colon === -1
        ? []
        : [[rule.slice(0, colon).trim().toLowerCase(), value.trim()] as const];
    }),
  );
/** What an element says of its look itself: its `style` before its attributes. */
const saidBy =
  (element: Element, style = styleOf(element)) =>
  (name: string) => {
    const value = style.get(name) ?? element.getAttribute(name)?.trim();
    if (value === undefined || value === "inherit" || value === "") return undefined;
    return value.length > LONGEST_VALUE ? UNREAD : value;
  };
const isGiven = (value: string | null | undefined) =>
  value !== null && value !== undefined && value !== "" && value !== "none";
/** Other ways for a style to move an element, and to give a shape its outline. They are not read. */
const MOVES = ["translate", "rotate", "scale", "offset", "offset-path"];
const OUTLINES = ["d", "x", "y", "cx", "cy", "r", "rx", "ry", "width", "height"];
const NO_ORIGIN = /^0(?:px)?(?:\s+0(?:px)?)*$/;
/** How an element is moved in what holds it. Null when that cannot be read. */
function moveOf(element: Element, style: ReadonlyMap<string, string>): Matrix | null {
  if (MOVES.some((name) => isGiven(style.get(name)))) return null;
  const said = style.get("transform");
  return said === undefined
    ? transformed(element.getAttribute("transform"), false)
    : transformed(said, true);
}
/** The same for what the root holds, each around the corner of the drawing. */
function placeOf(element: Element, style: ReadonlyMap<string, string>): Matrix | null {
  if (OUTLINES.some((name) => style.has(name))) return null;
  const isMoved = isGiven(style.get("transform") ?? element.getAttribute("transform"));
  const origin = style.get("transform-origin") ?? element.getAttribute("transform-origin") ?? "0";
  return isMoved && !NO_ORIGIN.test(origin.trim()) ? null : moveOf(element, style);
}
const shareOf = (value: string | undefined) => {
  const [, number, unit] = NUMBER.exec(value ?? "") ?? [];
  if (number === undefined) return 1;
  return Math.max(0, Math.min(1, Number(number) / (unit === "%" ? 100 : 1)));
};

const hexOfParts = (parts: ReadonlyArray<number>) =>
  `#${parts.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
/** Any color of CSS as the design writes them. Null for one that is not a color. */
function hexOf(color: string, pen: CanvasRenderingContext2D): string | null {
  const tried = ["#000000", "#ffffff"].map((before) => {
    pen.fillStyle = before;
    pen.fillStyle = color;
    return String(pen.fillStyle);
  });
  const [read, again] = tried;
  if (read === undefined || read !== again) return null;
  if (read.startsWith("#")) return read;
  const [red, green, blue, alpha] = (/^rgba\(([^)]*)\)$/.exec(read)?.[1] ?? "")
    .split(",")
    .map(Number);
  if (alpha !== undefined) return hexOfParts([red!, green!, blue!, alpha * 255]);
  // Written in another space, as oklch is: what the screen makes of it.
  pen.clearRect(0, 0, 1, 1);
  pen.fillRect(0, 0, 1, 1);
  return hexOfParts([...pen.getImageData(0, 0, 1, 1).data]);
}

/** The outline of a shape, in the words of an SVG path. Null for an element that is not one. */
function outlineOf(element: Element, view: DesignSize): string | null {
  const length = (name: string, whole: number) => {
    const [, number, unit] = NUMBER.exec(element.getAttribute(name) ?? "") ?? [];
    return number === undefined
      ? undefined
      : (Number(number) * (unit === "%" ? whole : 1)) / (unit === "%" ? 100 : 1);
  };
  const across = (name: string) => length(name, view.width);
  const down = (name: string) => length(name, view.height);
  const oval = (x: number, y: number, rx: number, ry: number) =>
    `M${x - rx} ${y}A${rx} ${ry} 0 0 1 ${x + rx} ${y}A${rx} ${ry} 0 0 1 ${x - rx} ${y}Z`;
  const [x = 0, y = 0] = [across("x"), down("y")];
  const [cx = 0, cy = 0] = [across("cx"), down("cy")];
  switch (element.localName) {
    case "path":
      return element.getAttribute("d") ?? "";
    case "rect": {
      const [width = 0, height = 0] = [across("width"), down("height")];
      if (width <= 0 || height <= 0) return "";
      const [wide, high] = [across("rx"), down("ry")];
      const rx = Math.max(0, Math.min(wide ?? high ?? 0, width / 2));
      const ry = Math.max(0, Math.min(high ?? wide ?? 0, height / 2));
      if (rx === 0 || ry === 0) return `M${x} ${y}h${width}v${height}h${-width}Z`;
      const corner = (right: number, below: number) => `a${rx} ${ry} 0 0 1 ${right} ${below}`;
      return `M${x + rx} ${y}h${width - 2 * rx}${corner(rx, ry)}v${height - 2 * ry}${corner(-rx, ry)}h${2 * rx - width}${corner(-rx, -ry)}v${2 * ry - height}${corner(rx, -ry)}Z`;
    }
    case "circle": {
      const r = length("r", Math.hypot(view.width, view.height) / Math.SQRT2) ?? 0;
      return r > 0 ? oval(cx, cy, r, r) : "";
    }
    case "ellipse": {
      const [rx = 0, ry = 0] = [across("rx"), down("ry")];
      return rx > 0 && ry > 0 ? oval(cx, cy, rx, ry) : "";
    }
    case "line":
      return `M${across("x1") ?? 0} ${down("y1") ?? 0}L${across("x2") ?? 0} ${down("y2") ?? 0}`;
    case "polyline":
    case "polygon": {
      const points = (element.getAttribute("points") ?? "").trim();
      return points === "" ? "" : `M${points}${element.localName === "polygon" ? "Z" : ""}`;
    }
    default:
      return null;
  }
}

const isDrawnIn = ({ namespaceURI }: Element) =>
  // Code copied from a page often says nothing of what it is.
  namespaceURI === null || namespaceURI === "http://www.w3.org/2000/svg";
/** They show nothing themselves. What uses one of them shows it, and is counted there. */
const UNSEEN = new Set([
  "title",
  "desc",
  "metadata",
  "defs",
  "style",
  "script",
  "symbol",
  "clipPath",
  "mask",
  "filter",
  "marker",
  "pattern",
  "linearGradient",
  "radialGradient",
]);
/** What cuts or covers an element, and a design does not take from an SVG. */
const COVERS = ["clip-path", "mask", "filter", "marker-start", "marker-mid", "marker-end"];
function nameOf(element: Element): string | undefined {
  const title = [...element.children].find((each) => isDrawnIn(each) && each.localName === "title");
  const name = (title?.textContent ?? element.getAttribute("id") ?? "").replace(/\s+/g, " ").trim();
  return name === "" ? undefined : name.slice(0, LONGEST_NAME);
}

export function readSvg(text: string): Result.Result<ReadSvg, SvgProblem> {
  if (text.length > LONGEST_SVG) return Result.fail("too-large");
  // A few letters can stand for a text without end.
  if (/<!ENTITY/i.test(text)) return Result.fail("damaged");
  const parsed = new DOMParser().parseFromString(text.trim(), "image/svg+xml");
  const root = parsed.documentElement;
  if (root.localName !== "svg" || parsed.getElementsByTagName("parsererror").length > 0) {
    return Result.fail("damaged");
  }
  if (parsed.getElementsByTagName("*").length > MOST_ELEMENTS) {
    return Result.fail("too-many-shapes");
  }
  const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (pen === null) return Result.fail("damaged");

  const said = numbersIn(root.getAttribute("viewBox") ?? "");
  const own = (["width", "height"] as const).map((side) => {
    const [, number, unit] = NUMBER.exec(root.getAttribute(side) ?? "") ?? [];
    return number === undefined || unit === "%" || Number(number) <= 0 ? undefined : Number(number);
  });
  const hasView = said.length === 4 && said.every(Number.isFinite) && said[2]! > 0 && said[3]! > 0;
  const [left, top, width, height] = hasView
    ? (said as [number, number, number, number])
    : [0, 0, own[0] ?? 300, own[1] ?? 150];
  const scale = hasView
    ? Math.min(
        ...own.map((side, index) => (side === undefined ? Infinity : side / said[index + 2]!)),
      )
    : 1;
  const zoom = Number.isFinite(scale) ? scale : 1;

  const shapes: Array<ReadSvg["shapes"][number]> = [];
  // A style sheet shows in what it paints, wherever it is written.
  let isLeft = parsed.getElementsByTagName("style").length;
  let isTooMany = false;
  let wasRound = false;
  let wasGradient = false;

  /** How many shapes were read, shown or not. */
  let count = 0;

  // The same few colors come again and again, and one that is inherited comes for every shape.
  const colors = new Map<string, string | null>();
  const hexed = (color: string) => {
    let hex = colors.get(color);
    if (hex === undefined) colors.set(color, (hex = hexOf(color, pen)));
    return hex;
  };
  const stops = new Map<Element, Element | null>();
  const firstStopOf = (gradient: Element) => {
    let stop = stops.get(gradient);
    if (stop === undefined) {
      stop = [...gradient.children].find(({ localName }) => localName === "stop") ?? null;
      stops.set(gradient, stop);
    }
    return stop;
  };
  const gradients = new Map<string, string | null>();
  /** The first color of a gradient, or of the one it takes its colors from. */
  const colorOfGradient = (id: string): string | null => {
    const known = gradients.get(id);
    if (known !== undefined) return known;
    let color: string | null = null;
    let next: string | undefined = id;
    for (let step = 0; next !== undefined && step < MOST_STEPS; step++) {
      const gradient: Element | null = parsed.getElementById(next);
      if (gradient === null || !/^(?:linear|radial)Gradient$/.test(gradient.localName)) break;
      const stop = firstStopOf(gradient);
      if (stop !== null) {
        color = hexed(saidBy(stop)("stop-color") ?? "#000000");
        break;
      }
      const from = gradient.getAttribute("href") ?? gradient.getAttributeNS(XLINK, "href");
      next = from?.startsWith("#") === true ? from.slice(1) : undefined;
    }
    gradients.set(id, color);
    return color;
  };
  /**
   * The one color that stands for a paint: "none" where there is nothing to paint, null for a paint
   * that is not taken.
   */
  const colorOf = (paint: string, look: Look): string | null => {
    if (/^(?:none|transparent)$/i.test(paint)) return "none";
    if (/^currentcolor$/i.test(paint)) return hexed(look.color);
    if (!/^url\(/i.test(paint)) return hexed(paint);
    // Step by step: one pattern for it all would share out its spaces in every way there is.
    const end = paint.indexOf(")");
    if (end === -1) return null;
    const link = paint
      .slice(4, end)
      .trim()
      .replace(/^["']|["']$/g, "");
    const instead = paint.slice(end + 1).trim();
    const color = link.startsWith("#") ? colorOfGradient(link.slice(1)) : null;
    if (color !== null) wasGradient = true;
    if (color !== null || instead === "") return color;
    return instead.toLowerCase() === "none" ? "none" : hexed(instead);
  };

  /** Many apps cut the whole drawing at its own size, which takes nothing away. */
  const isWholeClip = (clip: string) => {
    const held = parsed.getElementById(/^url\(["']?#([^"')]*)/.exec(clip)?.[1] ?? "");
    const only = held?.childElementCount === 1 ? held.firstElementChild! : null;
    return (
      only?.localName === "rect" &&
      ["x", "y", "transform"].every((name) => !only.hasAttribute(name)) &&
      Number(only.getAttribute("width")) >= width &&
      Number(only.getAttribute("height")) >= height
    );
  };
  const take = (element: Element, matrix: Matrix, look: Look, opacity: number) => {
    const outline = outlineOf(element, { width, height });
    if (outline === null) return false;
    count++;
    if (outline === "" || look.visibility !== "visible" || opacity === 0) return true;
    const read = designPathFromSvg(outline);
    if (read === null) return false;
    const fill = element.localName === "line" ? "none" : colorOf(look.fill, look);
    const stroke = colorOf(look.stroke, look);
    const [a, b, c, d] = matrix;
    const [, across, unit] = NUMBER.exec(look["stroke-width"]) ?? [];
    const thick = unit === "%" || across === undefined ? 1 : Number(across);
    const strokeWidth = rounded(thick * Math.sqrt(Math.abs(a * d - b * c)), 3);
    const [fillShare, strokeShare] = [
      shareOf(look["fill-opacity"]),
      shareOf(look["stroke-opacity"]),
    ];
    const isFilled = fill !== null && fill !== "none" && fillShare > 0;
    const isStroked =
      stroke !== null &&
      stroke !== "none" &&
      strokeShare > 0 &&
      strokeWidth > 0 &&
      strokeWidth <= THICKEST;
    // Many icons start with an empty square that says how large they are.
    const isWhole =
      fill !== null && stroke !== null && (stroke === "none" || strokeWidth <= THICKEST);
    if (!isFilled && !isStroked) return isWhole;
    const path = mapDesignPath(read, (point) => at(matrix, point));
    const isNear = path.every(({ points }) =>
      points.every((point) =>
        [point, point.in, point.out].every(
          (spot) => spot === null || (Math.abs(spot.x) <= FURTHEST && Math.abs(spot.y) <= FURTHEST),
        ),
      ),
    );
    if (!isNear) return false;
    // A closed line has no ends, unless it is cut in dashes. A line of two points has no corner.
    const hasEnds = look["stroke-dasharray"] !== "none" || path.some(({ closed }) => !closed);
    const hasCorners =
      !/^(?:circle|ellipse)$/.test(element.localName) &&
      path.some(({ points }) => points.length > 2);
    if (
      isStroked &&
      ((look["stroke-linecap"] === "round" && hasEnds) ||
        (look["stroke-linejoin"] === "round" && hasCorners))
    ) {
      wasRound = true;
    }
    const name = nameOf(element);
    shapes.push({
      path,
      props: {
        ...(name !== undefined && { name }),
        ...(opacity < 1 && { opacity: rounded(opacity, 4) }),
        ...(look["fill-rule"] === "evenodd" && { fillRule: "evenodd" }),
        ...(isFilled && {
          fills: {
            base: {
              order: FIRST,
              kind: "solid",
              color: fill,
              ...(fillShare < 1 && { opacity: fillShare }),
            },
          },
        }),
        ...(isStroked && {
          strokes: {
            base: {
              order: FIRST,
              color: stroke,
              width: strokeWidth,
              ...(look["stroke-dasharray"] !== "none" && { style: "dashed" }),
              ...(strokeShare < 1 && { opacity: strokeShare }),
            },
          },
        }),
      },
    });
    // It is there, and still counted when one of its paints is not.
    return isWhole;
  };
  const walk = (holder: Element, matrix: Matrix, from: Look, above: number, depth: number) => {
    for (const element of holder.children) {
      if (count > MOST_SHAPES) {
        isTooMany = true;
        return;
      }
      // Notes of the app that made it are in words of their own.
      if (!isDrawnIn(element) || UNSEEN.has(element.localName)) continue;
      const style = styleOf(element);
      const say = saidBy(element, style);
      if (say("display") === "none") continue;
      const place = placeOf(element, style);
      if (place === null) {
        isLeft++;
        continue;
      }
      const next = after(matrix, place);
      const isCovered = COVERS.some((name) => {
        const cover = say(name);
        return isGiven(cover) && !(name === "clip-path" && isWholeClip(cover!));
      });
      const look = Object.fromEntries(
        Object.entries(from).map(([name, value]) => [name, say(name) ?? value]),
      ) as Look;
      const opacity = above * shareOf(say("opacity"));
      if (element.localName === "g" && depth < DESIGN_LIMITS.depth) {
        if (isCovered) isLeft++;
        walk(element, next, look, opacity, depth + 1);
      } else if (!take(element, next, look, opacity) || isCovered) isLeft++;
    }
  };
  const style = styleOf(root);
  const say = saidBy(root, style);
  // Around its middle. As the shapes are put where the pointer is, only how it turns them counts.
  const turned = moveOf(root, style);
  if (turned === null) isLeft++;
  const look = Object.fromEntries(
    Object.entries(INHERITED).map(([name, value]) => [name, say(name) ?? value]),
  ) as Look;
  const seen: Matrix = [zoom, 0, 0, zoom, -left * zoom, -top * zoom];
  walk(root, after(turned ?? UNMOVED, seen), look, shareOf(say("opacity")), 1);
  if (isTooMany || count > MOST_SHAPES) return Result.fail("too-many-shapes");
  if (shapes.length === 0) return Result.fail("empty");
  const title = [...root.children].some(({ localName }) => localName === "title");
  return Result.succeed({
    name: title ? nameOf(root) : undefined,
    shapes,
    left: isLeft,
    wasGradient,
    wasRound,
  });
}

/** The width of the strokes of what is made smaller. */
function scaledStrokes({ strokes }: DesignProps, scale: number): DesignProps {
  const base = isSettings(strokes) ? strokes.base : undefined;
  if (!isSettings(base) || typeof base.width !== "number") return {};
  return { strokes: { base: { ...base, width: rounded(base.width * scale, 3) } } };
}

/**
 * The shapes around a point of the page, in the frame that is there: together in a group, or alone
 * when there is one. Smaller where they would not fit in the frame, or in `room` on the page itself.
 */
export function placeSvg(
  tree: DesignTree,
  { shapes, name }: ReadSvg,
  groupName: string,
  point: DesignPoint,
  room: DesignSize,
) {
  const holder = holderAt(tree, point);
  const space = tree.nodes.get(holder)?.box ?? room;
  const natural = boundsOf(shapes.map(({ path }) => fittedDesignPath(path, { x: 0, y: 0 })))!;
  const scale = Math.min(
    1,
    space.width / Math.max(1, natural.width),
    space.height / Math.max(1, natural.height),
  );
  const middle = intoSpace(spaceOf(tree, holder), point);
  const corner = {
    x: Math.round(middle.x - (natural.width * scale) / 2),
    y: Math.round(middle.y - (natural.height * scale) / 2),
  };
  let characters = 0;
  const all = shapes.map(({ path, props }): NewDesignElement & { readonly rect: DesignRect } => {
    const moved = mapDesignPath(path, ({ x, y }) => ({
      x: (x - natural.x) * scale,
      y: (y - natural.y) * scale,
    }));
    const fitted = fittedDesignPath(moved, { x: 0, y: 0 });
    const strokes = scaledStrokes(props, scale);
    return {
      id: randomUUID(),
      type: "path",
      props: { ...props, ...strokes, ...fitted },
      rect: fitted,
    };
  });
  // More than one element, or one change, may hold.
  const made = all.filter(({ props: { data } }) => {
    const { length } = String(data);
    if (length > LONGEST_DATA || characters + length > MOST_DATA) return false;
    characters += length;
    return true;
  });
  const left = all.length - made.length;
  if (made.length === 0) return { operations: [], ids: [], left };
  const [only, ...others] = made;
  if (only !== undefined && others.length === 0) {
    const props = {
      ...only.props,
      name: name ?? only.props.name ?? groupName,
      x: corner.x + only.rect.x,
      y: corner.y + only.rect.y,
    };
    return { operations: createAll(tree, holder, [{ ...only, props }]), ids: [only.id], left };
  }
  const id = randomUUID();
  const { width, height } = boundsOf(made.map(({ rect }) => rect))!;
  const group = {
    name: name ?? groupName,
    ...corner,
    width: rounded(width, 3),
    height: rounded(height, 3),
  };
  const { orders } = placeDesignElements([], 0, made.length);
  const inside = made.map(({ id: shape, type, props }, index): DesignOperation => ({
    type: "create",
    id: DesignElementId.make(shape),
    parentId: DesignElementId.make(id),
    order: orders[index]!,
    elementType: type,
    props,
  }));
  const operations = [...createAll(tree, holder, [{ id, type: "group", props: group }]), ...inside];
  return { operations, ids: [id], left };
}
