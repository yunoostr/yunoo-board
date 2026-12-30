/** What a hand does to the points of a path. Everything here is in the path's own space. */
import {
  designCurves,
  type DesignPath,
  type DesignPathPoint,
  type DesignSubpath,
} from "@yunoo/shared/designPath";

import { minus, plus } from "../designGeometry";
import type { DesignPoint } from "../designView";
import { nearestOnPath } from "./pathShape";

/** A point by its place in the path. Only good for the path it was found in. */
export interface PenPoint {
  readonly subpath: number;
  readonly index: number;
}
export type PenSide = "in" | "out";
/** `corner` has no handle, `equal` has two that mirror each other, `free` has any others. */
export type PenKind = "corner" | "free" | "equal";

/** Two places closer than what is written are one. */
const SAME = 0.002;
const isSame = (one: DesignPoint, other: DesignPoint) =>
  Math.abs(one.x - other.x) < SAME && Math.abs(one.y - other.y) < SAME;
const spot = ({ x, y }: DesignPoint): DesignPoint => ({ x, y });
const lengthOf = ({ x, y }: DesignPoint) => Math.hypot(x, y);
const scaled = ({ x, y }: DesignPoint, by: number) => ({ x: x * by, y: y * by });
const mirrored = (handle: DesignPoint, around: DesignPoint) => minus(scaled(around, 2), handle);
const handleOr = (handle: DesignPoint, point: DesignPoint) =>
  isSame(handle, point) ? null : handle;
export const cornerAt = (point: DesignPoint): DesignPathPoint => ({
  ...spot(point),
  in: null,
  out: null,
});

export const pointAtPlace = (path: DesignPath, { subpath, index }: PenPoint) =>
  path[subpath]?.points[index];

const withSubpath = (
  path: DesignPath,
  at: number,
  change: (subpath: DesignSubpath) => DesignSubpath,
): DesignPath => path.map((subpath, index) => (index === at ? change(subpath) : subpath));
const withPoint = (
  path: DesignPath,
  at: PenPoint,
  change: (point: DesignPathPoint) => DesignPathPoint,
): DesignPath =>
  withSubpath(path, at.subpath, ({ points, closed }) => ({
    closed,
    points: points.map((point, index) => (index === at.index ? change(point) : point)),
  }));

/** The points on both sides of one: none past the end of an open part. */
function neighbours({ points, closed }: DesignSubpath, index: number) {
  const isAlone = points.length < 2;
  const before = index > 0 || (closed && !isAlone) ? points.at(index - 1) : undefined;
  const after = points[index + 1] ?? (closed && !isAlone ? points[0] : undefined);
  return { before, after };
}
/** Whether it starts or ends an open part, where only one handle draws something. */
export function isEnd(path: DesignPath, at: PenPoint) {
  const subpath = path[at.subpath];
  return (
    subpath !== undefined &&
    !subpath.closed &&
    (at.index === 0 || at.index === subpath.points.length - 1)
  );
}

export function kindOf(point: DesignPathPoint): PenKind {
  const { in: before, out: after } = point;
  if (before === null && after === null) return "corner";
  return before !== null && after !== null && isSame(mirrored(before, point), after)
    ? "equal"
    : "free";
}

/** A point elsewhere, with its handles. */
export const movedPoint = (path: DesignPath, at: PenPoint, by: DesignPoint) =>
  withPoint(path, at, (point) => ({
    ...plus(point, by),
    in: point.in && plus(point.in, by),
    out: point.out && plus(point.out, by),
  }));

/** A handle elsewhere, and the other one across from it when they are `equal`. */
export const movedHandle = (
  path: DesignPath,
  at: PenPoint,
  side: PenSide,
  to: DesignPoint,
  isEqual: boolean,
) =>
  withPoint(path, at, (point) => {
    const other = side === "in" ? "out" : "in";
    return {
      ...point,
      [side]: handleOr(to, point),
      ...(isEqual && { [other]: handleOr(mirrored(to, point), point) }),
    };
  });

/** Another point on a curve, which stays as it is drawn. Returns where the point is. */
export function withPointOn(
  path: DesignPath,
  { subpath, index, share }: PenPoint & { readonly share: number },
): { readonly path: DesignPath; readonly point: PenPoint } {
  const curve = path[subpath] === undefined ? undefined : designCurves(path[subpath])[index];
  if (curve === undefined) return { path, point: { subpath, index } };
  const { from, fromHandle, toHandle, to } = curve;
  const along = (one: DesignPoint, other: DesignPoint) =>
    plus(one, scaled(minus(other, one), share));
  const isStraight = isSame(fromHandle, from) && isSame(toHandle, to);
  // Cut in two as de Casteljau does: both halves lie on the curve.
  const [first, middle, last] = [
    along(from, fromHandle),
    along(fromHandle, toHandle),
    along(toHandle, to),
  ];
  const [before, after] = [along(first, middle), along(middle, last)];
  const added = along(before, after);
  const point: DesignPathPoint = isStraight
    ? cornerAt(along(from, to))
    : { ...added, in: handleOr(before, added), out: handleOr(after, added) };
  return {
    point: { subpath, index: index + 1 },
    path: withSubpath(path, subpath, ({ points, closed }) => {
      const changed = points.map((each, place) => {
        if (isStraight) return each;
        const isFrom = place === index;
        const isTo = place === (index + 1) % points.length;
        return {
          ...each,
          ...(isFrom && { out: handleOr(first, each) }),
          ...(isTo && { in: handleOr(last, each) }),
        };
      });
      return { closed, points: changed.toSpliced(index + 1, 0, point) };
    }),
  };
}

/** Where a new point goes when none is aimed at: in the middle of what follows one. */
export function middleAfter(path: DesignPath, { subpath, index }: PenPoint) {
  const count = path[subpath] === undefined ? 0 : designCurves(path[subpath]).length;
  return count === 0 ? null : { subpath, index: Math.min(index, count - 1), share: 0.5 };
}

/** Without a point. A part that has only one left goes too: it draws nothing. */
export const withoutPoint = (path: DesignPath, at: PenPoint): DesignPath =>
  withSubpath(path, at.subpath, ({ points, closed }) => ({
    closed,
    points: points.filter((_, index) => index !== at.index),
  })).filter(({ points }) => points.length > 1);

/** How far a new handle goes toward the next point. */
const REACH = 1 / 3;
/** Gives a point the handles of another kind, along the way the path goes through it. */
export function withKind(path: DesignPath, at: PenPoint, kind: PenKind): DesignPath {
  const subpath = path[at.subpath];
  const now = pointAtPlace(path, at);
  if (subpath === undefined || now === undefined) return path;
  if (kind === "corner") return withPoint(path, at, cornerAt);
  const { before, after } = neighbours(subpath, at.index);
  const { in: into, out } = now;
  // Any handles are free ones already.
  if (kind === "free" && (into !== null || out !== null)) return path;
  const way = [
    out !== null && into !== null ? minus(out, into) : null,
    out && minus(out, now),
    into && minus(now, into),
    minus(after ?? now, before ?? now),
  ].find((each) => each !== null && lengthOf(each) >= SAME) ?? { x: 1, y: 0 };
  const length = lengthOf(way);
  const toward = (next: DesignPoint | undefined, handle: DesignPoint | null) =>
    handle !== null
      ? lengthOf(minus(handle, now))
      : next === undefined
        ? 0
        : lengthOf(minus(next, now)) * REACH;
  const handles = [into, out].filter((handle) => handle !== null);
  const [back, forth] = [toward(before, into), toward(after, out)];
  // Between points at its own place, there is no way for handles to go.
  if (handles.length === 0 && back === 0 && forth === 0) return path;
  const both =
    handles.length > 0
      ? handles.reduce((sum, handle) => sum + lengthOf(minus(handle, now)), 0) / handles.length
      : Math.min(...[back, forth].filter((reach) => reach > 0));
  const reachTo = (reach: number) => plus(now, scaled(way, reach / length));
  const isFirst = !subpath.closed && at.index === 0;
  const isLast = !subpath.closed && at.index === subpath.points.length - 1;
  return withPoint(path, at, (point) => ({
    ...point,
    in: isFirst ? null : reachTo(-(kind === "equal" ? both : back)),
    out: isLast ? null : reachTo(kind === "equal" ? both : forth),
  }));
}

/** Closes a part with a straight side, or takes away the side that closes it. */
export const withClosed = (path: DesignPath, at: number, closed: boolean): DesignPath =>
  withSubpath(path, at, ({ points }) => ({
    closed,
    points: points.map((point, index) => ({
      ...point,
      ...(index === 0 && { in: null }),
      ...(index === points.length - 1 && { out: null }),
    })),
  }));

/**
 * The next point of the last part, with the handle that a drag pulls out of it. A path keeps no
 * handle that draws nothing, so the curve goes on from the one across.
 */
export const withNext = (
  path: DesignPath,
  to: DesignPoint,
  handle: DesignPoint | null,
): DesignPath =>
  withSubpath(path, path.length - 1, ({ points, closed }) => ({
    closed,
    points: [
      ...goingOn(points),
      { ...spot(to), in: handle && handleOr(mirrored(handle, to), to), out: null },
    ],
  }));
/** Points whose last one leaves the way the path came to it. */
export const goingOn = (points: ReadonlyArray<DesignPathPoint>) =>
  points.map((point, index) =>
    index === points.length - 1 && point.out === null && point.in !== null
      ? { ...point, out: mirrored(point.in, point) }
      : point,
  );
/** The last part going back to its first point. */
export const withLoop = (path: DesignPath, handle: DesignPoint | null): DesignPath =>
  withSubpath(path, path.length - 1, ({ points }) => ({
    closed: true,
    points: goingOn(points).map((point, index) => {
      const across = handle ?? point.out;
      return index === 0 ? { ...point, in: across && mirrored(across, point) } : point;
    }),
  }));

export type PenTarget =
  | (PenPoint & { readonly type: "handle"; readonly side: PenSide })
  | (PenPoint & { readonly type: "point" })
  | (PenPoint & { readonly type: "curve"; readonly share: number; readonly spot: DesignPoint });

/**
 * What of a path is under the pointer: the closest point or handle, else the curve. Only the chosen
 * point shows its handles. One that stands on its own point leaves it to the point.
 */
export function penTargetAt(
  path: DesignPath,
  to: DesignPoint,
  reach: number,
  chosen: PenPoint | null,
): PenTarget | null {
  let found: PenTarget | null = null;
  let closest = reach;
  const offer = (target: PenTarget, at: DesignPoint, isPreferred: boolean) => {
    const distance = lengthOf(minus(at, to));
    if (distance > closest || (distance === closest && found !== null && !isPreferred)) return;
    [found, closest] = [target, distance];
  };
  for (const [subpath, { points }] of path.entries()) {
    for (const [index, point] of points.entries()) {
      const isChosen = chosen?.subpath === subpath && chosen.index === index;
      offer({ type: "point", subpath, index }, point, isChosen);
    }
  }
  const point = chosen === null ? undefined : pointAtPlace(path, chosen);
  for (const side of ["in", "out"] as const) {
    const handle = point?.[side];
    if (chosen !== null && handle != null)
      offer({ type: "handle", side, ...chosen }, handle, false);
  }
  if (found !== null) return found;
  const near = nearestOnPath(path, to, reach);
  return near === null
    ? null
    : {
        type: "curve",
        subpath: near.subpath,
        index: near.index,
        share: near.share,
        spot: near.point,
      };
}
