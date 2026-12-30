/**
 * The curves that follow what a hand drew: as few as stay within a distance of it, so the pen has few
 * points to correct. After Schneider, "An Algorithm for Automatically Fitting Digitized Curves"
 * (Graphics Gems, 1990), with the sharp turns found first.
 */
import { DESIGN_LIMITS } from "@yunoo/contracts";
import { curveAt, type DesignCurve, type DesignPath } from "@yunoo/shared/designPath";

import { minus, plus } from "../designGeometry";
import type { DesignPoint } from "../designView";

type Points = ReadonlyArray<DesignPoint>;

const corner = ({ x, y }: DesignPoint) => ({ x, y, in: null, out: null });
const scaled = ({ x, y }: DesignPoint, by: number): DesignPoint => ({ x: x * by, y: y * by });
const dot = (one: DesignPoint, other: DesignPoint) => one.x * other.x + one.y * other.y;
const lengthOf = ({ x, y }: DesignPoint) => Math.hypot(x, y);
const unit = (point: DesignPoint): DesignPoint => {
  const length = lengthOf(point);
  return length === 0 ? { x: 0, y: 0 } : scaled(point, 1 / length);
};

/** Without those a hand did not mean to tell apart. The last one stays: the line ends there. */
export function spaced(points: Points, least: number): Array<DesignPoint> {
  const kept: Array<DesignPoint> = [];
  for (const point of points) {
    const before = kept.at(-1);
    if (before === undefined || lengthOf(minus(point, before)) >= least) kept.push(point);
  }
  const last = points.at(-1);
  if (last !== undefined && kept.length > 1) kept[kept.length - 1] = last;
  return kept;
}

/** Points to look at for a way: a hand that scribbles in one place never gets far from it. */
const MOST_LOOKS = 32;
/** The way from one of the points, `step` by `step`, as far as `reach`: one point alone may be off. */
function wayFrom(points: Points, index: number, step: 1 | -1, reach: number): DesignPoint {
  const from = points[index]!;
  let at = index;
  while (points[at + step] !== undefined && Math.abs(at - index) < MOST_LOOKS) {
    at += step;
    if (lengthOf(minus(points[at]!, from)) >= reach) break;
  }
  return unit(minus(points[at]!, from));
}

/** The cosine between the two ways from a point past which it is a corner: about 100 degrees. */
const SHARP = -0.17;
/** The points where the line turns so sharply that no curve goes through, both ends included. */
function cornersIn(points: Points, reach: number): ReadonlyArray<number> {
  const corners = [0];
  let best: { readonly index: number; readonly bend: number } | null = null;
  const close = () => {
    if (best !== null) corners.push(best.index);
    best = null;
  };
  for (let index = 1; index < points.length - 1; index++) {
    const bend = dot(wayFrom(points, index, -1, reach), wayFrom(points, index, 1, reach));
    // The sharpest of those that see the same turn.
    if (best !== null && lengthOf(minus(points[index]!, points[best.index]!)) > reach) close();
    if (bend > SHARP && (best === null || bend > best.bend)) best = { index, bend };
  }
  close();
  corners.push(points.length - 1);
  return corners;
}

const curve = (from: DesignPoint, out: DesignPoint, into: DesignPoint, to: DesignPoint) => ({
  from,
  fromHandle: out,
  toHandle: into,
  to,
});

/** The curve between the ends of `points`, leaving and coming in along two ways, that is nearest. */
function nearestCurve(
  points: Points,
  shares: ReadonlyArray<number>,
  length: number,
  leaving: DesignPoint,
  coming: DesignPoint,
): DesignCurve {
  const [from, to] = [points[0]!, points.at(-1)!];
  let [a, b, c, d, e] = [0, 0, 0, 0, 0];
  points.forEach((point, index) => {
    const share = shares[index]!;
    const left = 1 - share;
    const first = scaled(leaving, 3 * share * left * left);
    const second = scaled(coming, 3 * share * share * left);
    const still = curveAt(curve(from, from, to, to), share);
    const off = minus(point, still);
    a += dot(first, first);
    b += dot(first, second);
    c += dot(second, second);
    d += dot(first, off);
    e += dot(second, off);
  });
  const size = a * c - b * b;
  const span = lengthOf(minus(to, from));
  const [out, into] =
    Math.abs(size) < 1e-12 ? [0, 0] : [(d * c - e * b) / size, (a * e - b * d) / size];
  // Handles that go back, are lost or are longer than the line: a third of the way is what a plain
  // curve has.
  const isPlain = Math.min(out, into) < span * 1e-3 || Math.max(out, into) > length;
  const [one, other] = isPlain ? [span / 3, span / 3] : [out, into];
  return curve(from, plus(from, scaled(leaving, one)), plus(to, scaled(coming, other)), to);
}

/** Between two points alone, a curve that goes no farther than `room` from the line between them. */
function shortCurve(
  from: DesignPoint,
  to: DesignPoint,
  leaving: DesignPoint,
  coming: DesignPoint,
  room: number,
): DesignCurve {
  const span = lengthOf(minus(to, from));
  const along = unit(minus(to, from));
  const handle = (way: DesignPoint, ahead: DesignPoint) => {
    const forth = dot(way, ahead);
    const aside = forth <= 0 ? 1 : Math.sqrt(Math.max(0, 1 - forth * forth));
    return scaled(way, Math.min(span / 3, aside === 0 ? span : room / aside));
  };
  const back = scaled(along, -1);
  return curve(from, plus(from, handle(leaving, along)), plus(to, handle(coming, back)), to);
}

function alongLine(points: Points) {
  let length = 0;
  const lengths = points.map((point, index) => {
    length += index === 0 ? 0 : lengthOf(minus(point, points[index - 1]!));
    return length;
  });
  return { length, shares: lengths.map((each): number => each / length) };
}

/** Newton's step towards the place of the curve that is nearest to `point`. */
function nearerShare(fitted: DesignCurve, point: DesignPoint, share: number): number {
  const { from, fromHandle, toHandle, to } = fitted;
  const steps = [
    minus(fromHandle, from),
    minus(toHandle, fromHandle),
    minus(to, toHandle),
  ] as const;
  const left = 1 - share;
  const first = scaled(
    plus(
      plus(scaled(steps[0], left * left), scaled(steps[1], 2 * left * share)),
      scaled(steps[2], share * share),
    ),
    3,
  );
  const second = scaled(
    plus(scaled(minus(steps[1], steps[0]), left), scaled(minus(steps[2], steps[1]), share)),
    6,
  );
  const off = minus(curveAt(fitted, share), point);
  const slope = dot(first, first) + dot(off, second);
  return slope === 0 ? share : Math.min(1, Math.max(0, share - dot(off, first) / slope));
}

/** How far the curve is from the point it is farthest from, squared. */
function farthest(points: Points, fitted: DesignCurve, shares: ReadonlyArray<number>) {
  let [most, at] = [0, Math.floor(points.length / 2)];
  for (let index = 1; index < points.length - 1; index++) {
    const off = minus(curveAt(fitted, shares[index]!), points[index]!);
    const distance = dot(off, off);
    if (distance > most) [most, at] = [distance, index];
  }
  return { most, at };
}

const offLine = (from: DesignPoint, to: DesignPoint, point: DesignPoint) => {
  const way = minus(to, from);
  const share = dot(minus(point, from), way) / dot(way, way);
  return lengthOf(minus(point, plus(from, scaled(way, Math.min(1, Math.max(0, share))))));
};
/**
 * The other way round: where the curve leaves the line from one point to the next by more than `room`,
 * as the hand did not go there. Null when it does nowhere.
 */
function straysAt(
  points: Points,
  fitted: DesignCurve,
  shares: ReadonlyArray<number>,
  room: number,
): number | null {
  let [most, at]: [number, number | null] = [room, null];
  for (let index = 1; index < points.length; index++) {
    const [before, after] = [shares[index - 1]!, shares[index]!];
    for (const part of [0.25, 0.5, 0.75]) {
      const place = curveAt(fitted, before + (after - before) * part);
      const off = offLine(points[index - 1]!, points[index]!, place);
      if (off > most) [most, at] = [off, Math.min(index, points.length - 2)];
    }
  }
  return at;
}

const TRIES = 5;
/** At 80 letters each, which is more than one takes, a path can still be written. */
const MOST_CURVES = DESIGN_LIMITS.pathLength / 80;
function curvesAlong(
  all: Points,
  leavingFirst: DesignPoint,
  comingLast: DesignPoint,
  tolerance: number,
): ReadonlyArray<DesignCurve> {
  const made: Array<DesignCurve> = [];
  const room = 2 * tolerance;
  // A list instead of calls: a long line may be cut thousands of times.
  const left = [{ points: all, leaving: leavingFirst, coming: comingLast }];
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    const { points, leaving, coming } = next;
    if (points.length === 2) {
      made.push(shortCurve(points[0]!, points[1]!, leaving, coming, room));
      continue;
    }
    const { length, shares: first } = alongLine(points);
    let shares = first;
    let fitted = nearestCurve(points, shares, length, leaving, coming);
    let off = farthest(points, fitted, shares);
    for (let index = 0; index < TRIES && off.most > tolerance ** 2; index++) {
      // Too far for a few steps to change that.
      if (off.most > (6 * tolerance) ** 2) break;
      shares = shares.map((share, at) => nearerShare(fitted, points[at]!, share));
      fitted = nearestCurve(points, shares, length, leaving, coming);
      off = farthest(points, fitted, shares);
    }
    const at = off.most > tolerance ** 2 ? off.at : straysAt(points, fitted, shares, room);
    if (at === null) {
      made.push(fitted);
      continue;
    }
    const through = unit(minus(wayFrom(points, at, 1, room), wayFrom(points, at, -1, room)));
    left.push(
      { points: points.slice(at), leaving: through, coming },
      { points: points.slice(0, at + 1), leaving, coming: scaled(through, -1) },
    );
  }
  return made;
}

/**
 * The points of a pencil as a path that is nowhere farther than about `tolerance` from them. One
 * point is a dot: a line that is too short to be seen, with round ends.
 */
export function fitStroke(drawn: Points, tolerance: number): DesignPath {
  const points = spaced(drawn, tolerance / 2);
  const [first] = points;
  if (first === undefined) return [];
  if (points.length === 1) {
    return [{ closed: false, points: [first, plus(first, { x: 0.01, y: 0 })].map(corner) }];
  }
  const reach = 4 * tolerance;
  const corners = cornersIn(points, reach);
  const curves = corners.slice(1).flatMap((to, index) => {
    const part = points.slice(corners[index], to + 1);
    return curvesAlong(
      part,
      wayFrom(part, 0, 1, reach),
      wayFrom(part, part.length - 1, -1, reach),
      tolerance,
    );
  });
  if (curves.length >= MOST_CURVES) return fitStroke(drawn, 2 * tolerance);
  return [
    {
      closed: false,
      points: [
        { ...first, in: null, out: curves[0]!.fromHandle },
        ...curves.map(({ to, toHandle }, index) => ({
          ...to,
          in: toHandle,
          out: curves[index + 1]?.fromHandle ?? null,
        })),
      ],
    },
  ];
}

/** The points as they are, for while the hand is still drawing. */
export const roughStroke = (points: Points): DesignPath => [
  { closed: false, points: points.map(corner) },
];
