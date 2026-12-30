/** Where the curves of a path are, for what aims at them. */
import type { DesignElement } from "@yunoo/contracts";
import {
  curveAt,
  type DesignCurve,
  designCurves,
  type DesignPath,
  designPathBounds,
  readDesignPath,
} from "@yunoo/shared/designPath";

import type { DesignPoint, DesignRect } from "../designView";

interface PathShape {
  readonly path: DesignPath;
  /** In the element's own space. Null for one that draws nothing. */
  readonly bounds: DesignRect | null;
}

/** Each element object is read once: it changes whenever its settings do. */
const shapes = new WeakMap<DesignElement, PathShape>();
export function pathShape(element: DesignElement): PathShape {
  const known = shapes.get(element);
  if (known !== undefined) return known;
  const { data } = element.props;
  const path = (typeof data === "string" ? readDesignPath(data) : null) ?? [];
  const shape = { path, bounds: designPathBounds(path) };
  shapes.set(element, shape);
  return shape;
}

/** Straight steps that stand for one curve: further from it than a thousandth of its size, never. */
const STEPS = 32;
const isStraight = ({ from, fromHandle, toHandle, to }: DesignCurve) =>
  fromHandle.x === from.x && fromHandle.y === from.y && toHandle.x === to.x && toHandle.y === to.y;

/** Whether `point` is in what a fill covers, an open part closed by a straight line as SVG does. */
export function isInPath(path: DesignPath, rule: "nonzero" | "evenodd", point: DesignPoint) {
  let turns = 0;
  let crossings = 0;
  for (const subpath of path) {
    const { points } = subpath;
    if (points.length === 0) continue;
    const curves = designCurves(subpath);
    let before: DesignPoint = points[0]!;
    const cross = (to: DesignPoint) => {
      if (before.y > point.y !== to.y > point.y) {
        const x = before.x + ((point.y - before.y) * (to.x - before.x)) / (to.y - before.y);
        if (x > point.x) {
          turns += to.y > before.y ? 1 : -1;
          crossings++;
        }
      }
      before = to;
    };
    for (const curve of curves) {
      if (!isStraight(curve)) {
        for (let step = 1; step < STEPS; step++) cross(curveAt(curve, step / STEPS));
      }
      cross(curve.to);
    }
    cross(points[0]!);
  }
  return rule === "evenodd" ? crossings % 2 === 1 : turns !== 0;
}

export interface NearestOnPath {
  readonly distance: number;
  readonly point: DesignPoint;
  readonly subpath: number;
  /** The curve that leaves this point of the subpath, and how far along it. */
  readonly index: number;
  readonly share: number;
}

const distanceTo = (one: DesignPoint, other: DesignPoint) =>
  Math.hypot(one.x - other.x, one.y - other.y);

function nearestOnCurve(curve: DesignCurve, to: DesignPoint) {
  const { from, to: end } = curve;
  if (isStraight(curve)) {
    const [x, y] = [end.x - from.x, end.y - from.y];
    const length = x * x + y * y;
    const along = length === 0 ? 0 : ((to.x - from.x) * x + (to.y - from.y) * y) / length;
    // A share of the line itself.
    const share = Math.min(1, Math.max(0, along));
    const point = { x: from.x + x * share, y: from.y + y * share };
    return { share, point, distance: distanceTo(point, to) };
  }
  let share = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (let step = 0; step <= STEPS; step++) {
    const away = distanceTo(curveAt(curve, step / STEPS), to);
    if (away < distance) [share, distance] = [step / STEPS, away];
  }
  // Halved until what is left is less than anyone sees at the highest zoom.
  for (let reach = 1 / STEPS; reach > 1e-7; reach /= 2) {
    for (const next of [share - reach, share + reach]) {
      if (next < 0 || next > 1) continue;
      const away = distanceTo(curveAt(curve, next), to);
      if (away < distance) [share, distance] = [next, away];
    }
  }
  return { share, point: curveAt(curve, share), distance };
}

/** The place of a path that is closest to a point, when it is not further than `reach`. */
export function nearestOnPath(
  path: DesignPath,
  to: DesignPoint,
  reach: number,
): NearestOnPath | null {
  let nearest: NearestOnPath | null = null;
  let closest = reach;
  for (const [subpath, part] of path.entries()) {
    for (const [index, curve] of designCurves(part).entries()) {
      // A curve stays within its points and handles.
      const spots = [curve.from, curve.fromHandle, curve.toHandle, curve.to];
      const isFar = (["x", "y"] as const).some(
        (axis) =>
          spots.every((spot) => spot[axis] < to[axis] - closest) ||
          spots.every((spot) => spot[axis] > to[axis] + closest),
      );
      if (isFar) continue;
      const found = nearestOnCurve(curve, to);
      if (found.distance > closest) continue;
      closest = found.distance;
      nearest = { ...found, subpath, index };
    }
  }
  return nearest;
}
