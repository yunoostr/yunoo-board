/**
 * Lines that hang on other elements (`from`, `to`), and curved ones. Where such a line goes is worked
 * out from the places of what it hangs on, the same way by every screen and by the server, and never
 * written when one of these moves: the settings of the line only say where an end goes that has
 * nothing to hang on any more.
 */
import type { DesignElement, DesignProps } from "@yunoo/contracts";

type Json = DesignProps[string];
type Element = Pick<DesignElement, "type" | "props">;

export interface DesignSpot {
  readonly x: number;
  readonly y: number;
}
/** What an end hangs on, on the page: a box turned around its middle, in degrees. */
export interface DesignArrowBox {
  readonly middle: DesignSpot;
  readonly angle: number;
  readonly width: number;
  readonly height: number;
  /** An ellipse: the line stops at its edge, not at its box. */
  readonly isRound: boolean;
}
/** Where a line goes, on the page. A straight one has its handles on its ends. */
export interface DesignArrowRoute {
  readonly start: DesignSpot;
  readonly startHandle: DesignSpot;
  readonly endHandle: DesignSpot;
  readonly end: DesignSpot;
}

const ENDS = ["from", "to"] as const;
const isLinked = (value: Json | undefined): value is string => typeof value === "string";

/** Whether an end of a line hangs on an element, there or not. */
export const isAttachedLine = ({ type, props }: Element): boolean =>
  type === "line" && ENDS.some((end) => isLinked(props[end]));
/**
 * Whether where a line goes is worked out. No frame lays such a line out: it goes over what the frame
 * holds.
 */
export const isRoutedLine = (element: Element): boolean =>
  isAttachedLine(element) || (element.type === "line" && element.props.curved === true);
/** Whether a frame that lays out what it holds gives an element a place. */
export const isInDesignFlow = (element: Element): boolean =>
  element.props.hidden !== true && !isRoutedLine(element);

/** The settings of a line with its ends on what `idOf` says. Null leaves that end where it is saved. */
export function withLineEnds(
  { type, props }: Element,
  idOf: (id: string) => string | null,
): DesignProps {
  if (!isAttachedLine({ type, props })) return props;
  const { from, to, ...rest } = props;
  const [first, last] = [from, to].map((id) => (isLinked(id) ? idOf(id) : null));
  return { ...rest, ...(first != null && { from: first }), ...(last != null && { to: last }) };
}

/**
 * The element that an end of `line` hangs on. Null when there is none that it can: a line, what is
 * not there or on another page, or the line itself and what holds it.
 */
export function lineTarget<E extends Pick<DesignElement, "id" | "parentId" | "type" | "props">>(
  get: (id: string) => E | undefined,
  line: E,
  end: "from" | "to",
): E | null {
  const id = line.props[end];
  const target = isLinked(id) ? get(id) : undefined;
  if (target === undefined || target.type === "line" || target.type === "page") return null;
  const rootOf = (element: E): string | null => {
    // No deeper than a file goes, whatever its links say.
    let top: E = element;
    for (let left = 200; top.parentId !== null && left > 0; left--) {
      const parent = get(top.parentId);
      if (parent === undefined) return top.parentId;
      if (parent === target && element === line) return null;
      top = parent;
    }
    return top.id;
  };
  const root = rootOf(line);
  return root !== null && root === rootOf(target) ? target : null;
}

/** Between an arrow head and what it points at. */
const GAP = 4;
/** How much of the way a curve goes before it bends, and at least how far. */
const BEND = 0.55;
const LEAST_BEND = 24;

const plus = (one: DesignSpot, other: DesignSpot, times = 1): DesignSpot => ({
  x: one.x + other.x * times,
  y: one.y + other.y * times,
});
const minus = (one: DesignSpot, other: DesignSpot) => plus(one, other, -1);
const lengthOf = ({ x, y }: DesignSpot) => Math.hypot(x, y);
const along = (one: DesignSpot, other: DesignSpot) => one.x * other.x + one.y * other.y;
/** Turned around 0,0, clockwise. */
export function turned({ x, y }: DesignSpot, degrees: number): DesignSpot {
  if (degrees % 360 === 0) return { x, y };
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

interface Edges {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}
/** The upright rectangle around a box. */
function edgesOf({ middle, angle, width, height }: DesignArrowBox): Edges {
  const radians = (angle * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(radians)), Math.abs(Math.sin(radians))];
  const [x, y] = [(width * cos + height * sin) / 2, (width * sin + height * cos) / 2];
  return {
    left: middle.x - x,
    right: middle.x + x,
    top: middle.y - y,
    bottom: middle.y + y,
  };
}

/** Where a way out of a box, from a point in it, passes its edge. */
function edgeFrom(box: DesignArrowBox, inside: DesignSpot, way: DesignSpot): DesignSpot {
  const at = turned(minus(inside, box.middle), -box.angle);
  const to = turned(way, -box.angle);
  const [wide, tall] = [box.width / 2, box.height / 2];
  if (wide === 0 || tall === 0) return inside;
  let times: number;
  if (box.isRound) {
    const [x, y] = [at.x / wide, at.y / tall];
    const [dx, dy] = [to.x / wide, to.y / tall];
    const speed = dx * dx + dy * dy;
    const half = x * dx + y * dy;
    const out = x * x + y * y - 1;
    times = speed === 0 ? 0 : (-half + Math.sqrt(Math.max(0, half * half - speed * out))) / speed;
  } else {
    const until = (from: number, by: number, edge: number) =>
      Math.abs(by) < 1e-9 ? Number.POSITIVE_INFINITY : (Math.sign(by) * edge - from) / by;
    times = Math.min(until(at.x, to.x, wide), until(at.y, to.y, tall));
  }
  return Number.isFinite(times) ? plus(inside, way, Math.max(0, times)) : inside;
}

const point = (middle: DesignSpot): DesignArrowBox => ({
  middle,
  angle: 0,
  width: 0,
  height: 0,
  isRound: false,
});
const straight = (start: DesignSpot, end: DesignSpot): DesignArrowRoute => ({
  start,
  startHandle: start,
  endHandle: end,
  end,
});

/** The middle of what two stretches share, when it is at least half of the shorter one. */
function sharedMiddle(from: number, to: number, otherFrom: number, otherTo: number) {
  const [low, high] = [Math.max(from, otherFrom), Math.min(to, otherTo)];
  const least = Math.min(to - from, otherTo - otherFrom) / 2;
  return high < low || high - low < least ? null : (low + high) / 2;
}

/** A straight line between two boxes: upright or level when they are side by side. */
function straightRoute(from: DesignArrowBox, to: DesignArrowBox) {
  const [one, other] = [edgesOf(from), edgesOf(to)];
  let [start, end] = [from.middle, to.middle];
  if (from.angle % 90 === 0 && to.angle % 90 === 0) {
    const isBeside = one.right <= other.left || other.right <= one.left;
    const isAbove = one.bottom <= other.top || other.bottom <= one.top;
    const y = isBeside ? sharedMiddle(one.top, one.bottom, other.top, other.bottom) : null;
    const x = isAbove ? sharedMiddle(one.left, one.right, other.left, other.right) : null;
    if (y !== null)
      [start, end] = [
        { ...start, y },
        { ...end, y },
      ];
    else if (x !== null)
      [start, end] = [
        { ...start, x },
        { ...end, x },
      ];
  }
  const way = minus(end, start);
  const [first, last] = [edgeFrom(from, start, way), edgeFrom(to, end, minus(start, end))];
  // One is on the other: there is no way between their edges.
  return along(minus(last, first), way) > 0 ? straight(first, last) : straight(start, end);
}

/** The way out of each of two boxes that a curve takes. Null when one is on the other. */
function waysOut(from: DesignArrowBox, to: DesignArrowBox) {
  const [one, other] = [edgesOf(from), edgesOf(to)];
  const across = Math.max(other.left - one.right, one.left - other.right);
  const down = Math.max(other.top - one.bottom, one.top - other.bottom);
  if (across < 0 && down < 0) return null;
  const right = { x: other.left + other.right >= one.left + one.right ? 1 : -1, y: 0 };
  const below = { x: 0, y: other.top + other.bottom >= one.top + one.bottom ? 1 : -1 };
  const back = ({ x, y }: DesignSpot) => ({ x: -x + 0, y: -y + 0 });
  if (across <= 0 && down > 0) return { out: below, into: back(below) };
  if (down <= 0) return { out: right, into: back(right) };
  // From the bottom of the upper one to the side of the lower one, whichever comes first.
  return below.y > 0 ? { out: below, into: back(right) } : { out: right, into: back(below) };
}

/**
 * Where a line goes. An end is a box it hangs on, or a point of the page. `gaps` is for the ends
 * with a head.
 */
export function routeLine(
  from: DesignArrowBox | DesignSpot,
  to: DesignArrowBox | DesignSpot,
  isCurved: boolean,
  gaps: { readonly start: boolean; readonly end: boolean },
): DesignArrowRoute {
  const boxOf = (end: DesignArrowBox | DesignSpot) => ("middle" in end ? end : point(end));
  const [one, other] = [boxOf(from), boxOf(to)];
  const ways = isCurved ? waysOut(one, other) : null;
  if (ways === null) {
    const { start, end } = straightRoute(one, other);
    const way = minus(end, start);
    const length = lengthOf(way);
    // Two ends that both step back leave something between them.
    const most = length / 3;
    const step = (isGap: boolean) => (length === 0 || !isGap ? 0 : Math.min(GAP, most) / length);
    return straight(
      plus(start, way, step(gaps.start && "middle" in from)),
      plus(end, way, -step(gaps.end && "middle" in to)),
    );
  }
  const { out, into } = ways;
  const [first, last] = [edgeFrom(one, one.middle, out), edgeFrom(other, other.middle, into)];
  const most = lengthOf(minus(last, first)) / 3;
  const start = plus(first, out, gaps.start && "middle" in from ? Math.min(GAP, most) : 0);
  const end = plus(last, into, gaps.end && "middle" in to ? Math.min(GAP, most) : 0);
  const way = minus(end, start);
  const least = Math.min(LEAST_BEND, lengthOf(way) / 2);
  return {
    start,
    startHandle: plus(start, out, Math.max(least, BEND * along(way, out))),
    endHandle: plus(end, into, Math.max(least, -BEND * along(way, into))),
    end,
  };
}
