/**
 * The curves of a `path` element: read from its `data` and written back, the same way by the client
 * and the server. `data` is one text in the element's own box, so two people never mix halves of a
 * curve: whoever comes second is refused.
 */
import { DESIGN_LIMITS } from "@yunoo/contracts";

interface Spot {
  readonly x: number;
  readonly y: number;
}

/** A point of a curve, with its handles where they stand. Null for a side that leaves straight. */
export interface DesignPathPoint extends Spot {
  /** Bends what comes to the point. */
  readonly in: Spot | null;
  /** Bends what leaves it. */
  readonly out: Spot | null;
}
export interface DesignSubpath {
  readonly points: ReadonlyArray<DesignPathPoint>;
  /** The last point goes on to the first one, which is not written twice. */
  readonly closed: boolean;
}
/** One inside another makes a hole, by the element's `fillRule`. */
export type DesignPath = ReadonlyArray<DesignSubpath>;

/** From one point to the next: a cubic curve, whose handles are on its ends when it is straight. */
export interface DesignCurve {
  readonly from: Spot;
  readonly fromHandle: Spot;
  readonly toHandle: Spot;
  readonly to: Spot;
}

/** Of an element's settings. */
const LARGEST = 1_000_000;
/** Two places closer than what is written are one. */
const SAME = 0.0005;
const isSame = (one: Spot, other: Spot) =>
  Math.abs(one.x - other.x) < SAME && Math.abs(one.y - other.y) < SAME;
const between = (from: Spot, to: Spot, share: number): Spot => ({
  x: from.x + (to.x - from.x) * share,
  y: from.y + (to.y - from.y) * share,
});
const spot = ({ x, y }: Spot): Spot => ({ x, y });

/** How many numbers each command of SVG takes. */
const TAKES: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

/** An arc of an ellipse as cubic curves, a quarter turn each at most: from SVG's own formulas. */
function arcCurves(
  from: Spot,
  [rx, ry, tilt, isLarge, isClockwise]: ReadonlyArray<number>,
  to: Spot,
): ReadonlyArray<readonly [Spot, Spot, Spot]> {
  let [wide, tall] = [Math.abs(rx!), Math.abs(ry!)];
  // Only the very same place, as in SVG: a circle in one arc ends right beside its start.
  if (from.x === to.x && from.y === to.y) return [];
  if (wide === 0 || tall === 0) return [[from, to, to]];
  const angle = (tilt! * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const half = { x: (from.x - to.x) / 2, y: (from.y - to.y) / 2 };
  const own = { x: cos * half.x + sin * half.y, y: cos * half.y - sin * half.x };
  // Too small to go from one end to the other, it grows until it does.
  const short = (own.x / wide) ** 2 + (own.y / tall) ** 2;
  if (short > 1) [wide, tall] = [wide * Math.sqrt(short), tall * Math.sqrt(short)];
  const spread = (wide * own.y) ** 2 + (tall * own.x) ** 2;
  const away =
    Math.sqrt(Math.max(0, ((wide * tall) ** 2 - spread) / spread)) *
    (isLarge === isClockwise ? -1 : 1);
  const center = { x: (away * wide * own.y) / tall, y: (-away * tall * own.x) / wide };
  const middle = between(from, to, 0.5);
  const start = Math.atan2((own.y - center.y) / tall, (own.x - center.x) / wide);
  let turn = Math.atan2((-own.y - center.y) / tall, (-own.x - center.x) / wide) - start;
  if (isClockwise === 0 && turn > 0) turn -= 2 * Math.PI;
  if (isClockwise !== 0 && turn < 0) turn += 2 * Math.PI;
  const onPage = (x: number, y: number): Spot => {
    const [across, down] = [center.x + wide * x, center.y + tall * y];
    return { x: middle.x + cos * across - sin * down, y: middle.y + sin * across + cos * down };
  };
  const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9));
  const step = turn / count;
  const reach = (4 / 3) * Math.tan(step / 4);
  return Array.from({ length: count }, (_, index) => {
    const [one, other] = [start + index * step, start + (index + 1) * step];
    const [cosOne, sinOne] = [Math.cos(one), Math.sin(one)];
    const [cosOther, sinOther] = [Math.cos(other), Math.sin(other)];
    return [
      onPage(cosOne - reach * sinOne, sinOne + reach * cosOne),
      onPage(cosOther + reach * sinOther, sinOther - reach * cosOther),
      index === count - 1 ? to : onPage(cosOther, sinOther),
    ] as const;
  });
}

interface Mirrored {
  readonly kind: "C" | "Q";
  readonly handle: Spot;
}
interface Drawn {
  readonly points: Array<{ x: number; y: number; in: Spot | null; out: Spot | null }>;
  closed: boolean;
}

/**
 * Any `d` of an SVG path: relative, shortened, with arcs. Arcs and quadratic curves become cubic
 * ones. Null when it is not one, or is past the limits of a design.
 */
export function designPathFromSvg(d: string): DesignPath | null {
  // Each match starts where the last one ended, so a long text is read once.
  const number = /[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/y;
  const flag = /[\s,]*([01])/y;
  const command = /[\s,]*([A-Za-z])/y;
  let at = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const found = pattern.exec(d)?.[1];
    if (found !== undefined) at = pattern.lastIndex;
    return found;
  };

  const drawn: Array<Drawn> = [];
  let count = 0;
  let current: Drawn | null = null;
  let here: Spot = { x: 0, y: 0 };
  let start = here;
  /** The last handle, which S and T mirror, and the kind of curve it was for. */
  let mirrored: Mirrored | null = null;
  let isWithin = true;
  const check = ({ x, y }: Spot) => {
    isWithin &&= Math.abs(x) <= LARGEST && Math.abs(y) <= LARGEST;
  };
  const add = (to: Drawn, point: Spot, handle: Spot | null = null) => {
    to.points.push({ ...point, in: handle, out: null });
    count++;
    check(point);
    here = point;
  };
  /** The subpath being drawn. After a Z, the next one starts where the last one did. */
  const drawing = (): Drawn => {
    if (current === null) {
      drawn.push((current = { points: [], closed: false }));
      add(current, here);
    }
    return current;
  };
  const lineTo = (to: Spot) => add(drawing(), to);
  const curveTo = (first: Spot, second: Spot, to: Spot) => {
    const into = drawing();
    into.points.at(-1)!.out = isSame(first, here) ? null : first;
    check(first);
    check(second);
    add(into, to, isSame(second, to) ? null : second);
  };
  const close = () => {
    if (current === null) return;
    const { points } = current;
    const last = points.at(-1)!;
    // Written back to its start, it says the first point twice.
    if (points.length > 1 && isSame(last, points[0]!)) {
      points.pop();
      points[0]!.in = last.in;
    }
    current.closed = true;
    current = null;
    here = start;
  };

  for (let name = take(command); name !== undefined; name = take(command)) {
    let kind = name.toUpperCase();
    const takes = TAKES[kind];
    if (takes === undefined || (drawn.length === 0 && kind !== "M")) return null;
    const isRelative = name !== kind;
    for (let isFirst = true; ; isFirst = false) {
      const values: Array<number> = [];
      while (values.length < takes) {
        const isFlag = kind === "A" && (values.length === 3 || values.length === 4);
        const value = take(isFlag ? flag : number);
        if (value === undefined) break;
        values.push(Number(value));
      }
      // The numbers of a command may come again without its letter.
      if (values.length === 0 && !isFirst) break;
      if (values.length < takes) return null;
      const from = here;
      const spotAt = (index: number): Spot => ({
        x: values[index]! + (isRelative ? from.x : 0),
        y: values[index + 1]! + (isRelative ? from.y : 0),
      });
      const mirror = (of: "C" | "Q"): Spot =>
        mirrored?.kind === of ? between(mirrored.handle, from, 2) : from;
      let next: Mirrored | null = null;
      if (kind === "M") {
        current = null;
        here = start = spotAt(0);
        drawing();
        // What follows a move without a letter is a line.
        kind = "L";
      } else if (kind === "L") lineTo(spotAt(0));
      else if (kind === "H") {
        lineTo({ x: values[0]! + (isRelative ? from.x : 0), y: from.y });
      } else if (kind === "V") {
        lineTo({ x: from.x, y: values[0]! + (isRelative ? from.y : 0) });
      } else if (kind === "C" || kind === "S") {
        const first = kind === "C" ? spotAt(0) : mirror("C");
        const second = spotAt(kind === "C" ? 2 : 0);
        curveTo(first, second, spotAt(kind === "C" ? 4 : 2));
        next = { kind: "C", handle: second };
      } else if (kind === "Q" || kind === "T") {
        const handle = kind === "Q" ? spotAt(0) : mirror("Q");
        const to = spotAt(kind === "Q" ? 2 : 0);
        curveTo(between(from, handle, 2 / 3), between(to, handle, 2 / 3), to);
        next = { kind: "Q", handle };
      } else if (kind === "A") {
        for (const curve of arcCurves(from, values, spotAt(5))) curveTo(...curve);
      } else close();
      mirrored = next;
      if (!isWithin || count > DESIGN_LIMITS.pathPoints) return null;
      if (takes === 0) break;
    }
  }
  return /^[\s,]*$/.test(d.slice(at)) ? drawn : null;
}

const STORED = /^[MLCZ0-9 ,.-]*$/;
/** What an element's `data` draws. Null when it is not written as this version writes it. */
export const readDesignPath = (data: string): DesignPath | null =>
  STORED.test(data) ? designPathFromSvg(data) : null;

/** The curves of a subpath, each from its point on, the one that closes it included. */
export const designCurves = ({ points, closed }: DesignSubpath): ReadonlyArray<DesignCurve> =>
  points.flatMap((from, index) => {
    const isLast = index === points.length - 1;
    if (isLast && (!closed || (points.length === 1 && from.out === null && from.in === null))) {
      return [];
    }
    const to = isLast ? points[0]! : points[index + 1]!;
    return [
      {
        from: spot(from),
        fromHandle: from.out ?? spot(from),
        toHandle: to.in ?? spot(to),
        to: spot(to),
      },
    ];
  });

const written = (value: number) => {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
};
const pair = ({ x, y }: Spot) => `${written(x)},${written(y)}`;

/** The `data` of an element. Places are kept to a thousandth. */
export const writeDesignPath = (path: DesignPath): string =>
  path
    .flatMap((subpath) => {
      const [first] = subpath.points;
      if (first === undefined) return [];
      const curves = designCurves(subpath);
      const steps = curves.map(({ from, fromHandle, toHandle, to }, index) => {
        const isStraight = pair(fromHandle) === pair(from) && pair(toHandle) === pair(to);
        if (!isStraight) return `C${pair(fromHandle)} ${pair(toHandle)} ${pair(to)}`;
        // Z draws the last straight side itself.
        return subpath.closed && index === curves.length - 1 ? "" : `L${pair(to)}`;
      });
      return [`M${pair(first)}${steps.join("")}${subpath.closed ? "Z" : ""}`];
    })
    .join("");

/** Every point and handle elsewhere. `to` has to keep straight lines straight. */
export const mapDesignPath = (path: DesignPath, to: (point: Spot) => Spot): DesignPath =>
  path.map(({ points, closed }) => ({
    closed,
    points: points.map((point) => ({
      ...to(spot(point)),
      in: point.in && to(point.in),
      out: point.out && to(point.out),
    })),
  }));

export const curveAt = ({ from, fromHandle, toHandle, to }: DesignCurve, share: number): Spot => {
  const left = 1 - share;
  const [a, b, c, d] = [left ** 3, 3 * left ** 2 * share, 3 * left * share ** 2, share ** 3];
  return {
    x: a * from.x + b * fromHandle.x + c * toHandle.x + d * to.x,
    y: a * from.y + b * fromHandle.y + c * toHandle.y + d * to.y,
  };
};

/** Where a curve turns back along an axis: there, or at its ends, it goes the furthest. */
function turningShares(from: number, first: number, second: number, to: number) {
  const a = to - from + 3 * (first - second);
  const b = 2 * (from - 2 * first + second);
  const c = first - from;
  const shares: Array<number> = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) shares.push(-c / b);
  } else {
    const root = b * b - 4 * a * c;
    if (root >= 0) {
      shares.push((-b + Math.sqrt(root)) / (2 * a), (-b - Math.sqrt(root)) / (2 * a));
    }
  }
  return shares.filter((share) => share > 0 && share < 1);
}

interface Rect extends Spot {
  readonly width: number;
  readonly height: number;
}

/** What the curves cover, without their strokes. Null when there is none. */
export function designPathBounds(path: DesignPath): Rect | null {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  const reach = ({ x, y }: Spot) => {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  };
  for (const subpath of path) {
    subpath.points.forEach(reach);
    for (const curve of designCurves(subpath)) {
      const { from, fromHandle, toHandle, to } = curve;
      for (const axis of ["x", "y"] as const) {
        for (const share of turningShares(from[axis], fromHandle[axis], toHandle[axis], to[axis])) {
          reach(curveAt(curve, share));
        }
      }
    }
  }
  return left > right ? null : { x: left, y: top, width: right - left, height: bottom - top };
}

/** A path as it is written in the box its curves cover, and where that box starts. */
export function writtenDesignPath(path: DesignPath) {
  const bounds = designPathBounds(path) ?? { x: 0, y: 0, width: 0, height: 0 };
  // Rounded before anything is worked out from them: nothing then moves by what is cut off.
  const corner = { x: written(bounds.x), y: written(bounds.y) };
  const data = writeDesignPath(
    mapDesignPath(path, ({ x, y }) => ({ x: x - corner.x, y: y - corner.y })),
  );
  return { corner, size: { width: written(bounds.width), height: written(bounds.height) }, data };
}

/**
 * The settings that put a path in the box its curves cover, with every curve where it was. `box` is
 * the one its places are written in now; without a size, it turns around what the curves cover.
 */
export function fittedDesignPath(
  path: DesignPath,
  box: {
    readonly x: number;
    readonly y: number;
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly rotation?: number | undefined;
  },
  /** For a path that goes in several places: it is written once. */
  { corner, size, data } = writtenDesignPath(path),
) {
  const middle = { x: corner.x + size.width / 2, y: corner.y + size.height / 2 };
  const half = {
    x: box.width === undefined ? middle.x : box.width / 2,
    y: box.height === undefined ? middle.y : box.height / 2,
  };
  const angle = ((box.rotation ?? 0) * Math.PI) / 180;
  const [cos, sin] = angle === 0 ? [1, 0] : [Math.cos(angle), Math.sin(angle)];
  const off = { x: middle.x - half.x, y: middle.y - half.y };
  return {
    x: written(box.x + half.x + cos * off.x - sin * off.y - size.width / 2),
    y: written(box.y + half.y + sin * off.x + cos * off.y - size.height / 2),
    ...size,
    data,
  };
}
