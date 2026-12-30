/**
 * What the shapes of a `combination` make together. It is never written in the file: each side works
 * it out from the shapes, so it follows them whoever changes them.
 */
import {
  DESIGN_LIMITS,
  type DesignCombineOperation,
  type DesignElement,
  type DesignProps,
} from "@yunoo/contracts";
import { FillRule, type Path, PathBoolean, PathBooleanOperation } from "path-bool";

import { compareDesignSiblings } from "./designOrder.ts";
import {
  curveAt,
  type DesignCurve,
  type DesignPath,
  type DesignPathPoint,
  designCurves,
  designPathBounds,
  designPathFromSvg,
  fittedDesignPath,
  writtenDesignPath,
  mapDesignPath,
  readDesignPath,
} from "./designPath.ts";
import { boxEdge, shapeCorners } from "./designShapes.ts";

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
/** The inside of a shape, where the combination has it. */
export interface DesignArea {
  readonly path: DesignPath;
  readonly isEvenOdd: boolean;
}
export interface DesignCombined {
  /** Filled by the `evenodd` rule. */
  readonly path: DesignPath;
  /** What the path covers. Null when the shapes leave nothing. */
  readonly bounds: Rect | null;
  /** What the shapes cover before they are combined. Null when none has an inside. */
  readonly around: Rect | null;
  /** The shapes are too much to combine, for good: they are drawn as they are. */
  readonly hasFailed: boolean;
  /** There was no time left for them. Until they are combined, they are drawn as they are too. */
  readonly isPending: boolean;
}
const NOTHING_MADE = { path: [], bounds: null, around: null };
const FAILED: DesignCombined = { ...NOTHING_MADE, hasFailed: true, isPending: false };
const PENDING: DesignCombined = { ...NOTHING_MADE, hasFailed: false, isPending: true };
export const isCombined = ({ hasFailed, isPending }: DesignCombined) => !hasFailed && !isPending;

const OPERATIONS: Readonly<Record<DesignCombineOperation, PathBooleanOperation>> = {
  unite: PathBooleanOperation.Union,
  subtract: PathBooleanOperation.Difference,
  intersect: PathBooleanOperation.Intersection,
  exclude: PathBooleanOperation.Exclusion,
};
/** What a file says, or the first one for a word this version does not know. */
export const combineOperationOf = ({ operation }: DesignProps): DesignCombineOperation =>
  typeof operation === "string" && Object.hasOwn(OPERATIONS, operation)
    ? (operation as DesignCombineOperation)
    : "unite";

const numberOr = (value: DesignProps[string] | undefined, other: number) =>
  typeof value === "number" ? value : other;

/** The inside of a shape in what holds it. `combined` is for one that is a combination itself. */
export function designAreaOf(
  { type, props }: Pick<DesignElement, "type" | "props">,
  combined: DesignCombined | null,
): DesignArea | null {
  if (props.hidden === true) return null;
  const size = { width: numberOr(props.width, 0), height: numberOr(props.height, 0) };
  let path: DesignPath | null = null;
  if (type === "combination") path = combined?.path ?? null;
  else if (type === "path")
    path = typeof props.data === "string" ? readDesignPath(props.data) : null;
  else if (type === "rectangle" || type === "ellipse") {
    path = designPathFromSvg(boxEdge(type, size, props.corners));
  } else if (type === "polygon" || type === "star") {
    const points = shapeCorners(type, props, size).map((point) => ({
      ...point,
      in: null,
      out: null,
    }));
    path = [{ points, closed: true }];
  }
  if (path === null) return null;
  // One without a size turns around the middle of what it covers from its corner on.
  const bounds = type === "combination" ? (combined?.around ?? null) : designPathBounds(path);
  const length = (side: "width" | "height", end: number) => numberOr(props[side], Math.max(0, end));
  const half = {
    x: length("width", bounds === null ? 0 : bounds.x + bounds.width) / 2,
    y: length("height", bounds === null ? 0 : bounds.y + bounds.height) / 2,
  };
  const angle = (numberOr(props.rotation, 0) * Math.PI) / 180;
  const [cos, sin] = angle === 0 ? [1, 0] : [Math.cos(angle), Math.sin(angle)];
  const middle = { x: numberOr(props.x, 0) + half.x, y: numberOr(props.y, 0) + half.y };
  return {
    path: mapDesignPath(path, ({ x, y }) => ({
      x: middle.x + cos * (x - half.x) - sin * (y - half.y),
      y: middle.y + sin * (x - half.x) + cos * (y - half.y),
    })),
    isEvenOdd: type === "combination" || props.fillRule === "evenodd",
  };
}

const pointsIn = (path: DesignPath) => path.reduce((sum, { points }) => sum + points.length, 0);

/** An open part is filled as if a straight line closed it. */
const edgesOf = (path: DesignPath): ReadonlyArray<DesignCurve> =>
  path.flatMap(({ points }) => designCurves({ points, closed: true }));

const segmentOf = ({ from, fromHandle, toHandle, to }: DesignCurve): Path[number] =>
  fromHandle.x === from.x && fromHandle.y === from.y && toHandle.x === to.x && toHandle.y === to.y
    ? ["L", [from.x, from.y], [to.x, to.y]]
    : ["C", [from.x, from.y], [fromHandle.x, fromHandle.y], [toHandle.x, toHandle.y], [to.x, to.y]];

/** Less than what is written of a place. */
const FLAT = 0.0005;
/** Straight steps that stand for a curve, to tell what crosses it. */
const STEPS = 8;
const isAt = (one: DesignCurve["from"], other: DesignCurve["from"]) =>
  one.x === other.x && one.y === other.y;
/** Pairs of steps looked at, before the count is given up. */
const MOST_LOOKS = 2_000_000;

/** The library cuts a drawing in this many parts across and down, where many curves are close. */
const PARTS = 256;
/** Parts that two curves share, over all the pairs. The library takes about a second for these. */
const MOST_SHARED = 8_000_000;

/**
 * Whether many long curves go through the same place, as the sides of a star with a hundred points:
 * the library compares each with all the others in every part of the drawing that both are in.
 */
function isTangled(curves: ReadonlyArray<DesignCurve>, around: Rect): boolean {
  const part = (length: number, whole: number) => (whole === 0 ? 0 : (length / whole) * PARTS);
  const boxes = curves
    .map((curve) => {
      const spots = Array.from({ length: STEPS + 1 }, (_, at) => curveAt(curve, at / STEPS));
      const [across, down] = [spots.map(({ x }) => x), spots.map(({ y }) => y)];
      const [left, top] = [Math.min(...across), Math.min(...down)];
      return { left, top, right: Math.max(...across), bottom: Math.max(...down) };
    })
    .sort((one, other) => one.left - other.left);
  let shared = 0;
  for (const [index, { right, top, bottom }] of boxes.entries()) {
    for (let next = index + 1; next < boxes.length; next++) {
      const other = boxes[next]!;
      if (other.left > right) break;
      const tall = Math.min(bottom, other.bottom) - Math.max(top, other.top);
      if (tall < 0) continue;
      const wide = Math.min(right, other.right) - other.left;
      shared += (part(wide, around.width) + 1) * (part(tall, around.height) + 1);
      if (shared > MOST_SHARED) return true;
    }
  }
  return false;
}

/**
 * Whether the curves cross too often: the time to combine them goes by that more than by how many
 * there are. Too many to be counted is too often as well.
 */
function crossesTooOften(curves: ReadonlyArray<DesignCurve>): boolean {
  const steps = curves
    .flatMap((curve) => {
      const count = segmentOf(curve)[0] === "L" ? 1 : STEPS;
      const spots = Array.from({ length: count + 1 }, (_, at) => curveAt(curve, at / count));
      return spots.slice(1).map((to, at) => ({ from: spots[at]!, to }));
    })
    .map(({ from, to }) => (from.x <= to.x ? { from, to } : { from: to, to: from }))
    .sort((one, other) => one.from.x - other.from.x);
  let looks = 0;
  let crossings = 0;
  for (const [index, { from, to }] of steps.entries()) {
    const side = ({ x, y }: DesignCurve["from"]) =>
      (to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x);
    for (let next = index + 1; next < steps.length; next++) {
      const other = steps[next]!;
      if (other.from.x > to.x) break;
      if (++looks > MOST_LOOKS) return true;
      if (Math.max(from.y, to.y) < Math.min(other.from.y, other.to.y)) continue;
      if (Math.max(other.from.y, other.to.y) < Math.min(from.y, to.y)) continue;
      // One goes on from the other. Two that have both ends in common are one over the other.
      if (isAt(from, other.from) !== isAt(to, other.to) || isAt(from, other.to)) continue;
      if (isAt(to, other.from) || side(other.from) * side(other.to) > 0) continue;
      const [wide, tall] = [other.to.x - other.from.x, other.to.y - other.from.y];
      const start = wide * (from.y - other.from.y) - tall * (from.x - other.from.x);
      const end = wide * (to.y - other.from.y) - tall * (to.x - other.from.x);
      if (start * end <= 0 && ++crossings > DESIGN_LIMITS.combinedCrossings) return true;
    }
  }
  return false;
}

/** Without the points in the middle of a straight side, which shapes that touch leave behind. */
function withoutIdle(points: ReadonlyArray<DesignPathPoint>): Array<DesignPathPoint> {
  const kept: Array<DesignPathPoint> = [];
  for (const [index, point] of points.entries()) {
    const before = kept.at(-1) ?? points.at(-1)!;
    const after = points[(index + 1) % points.length]!;
    const isStraight = !before.out && !point.in && !point.out && !after.in;
    const [x, y] = [after.x - before.x, after.y - before.y];
    const length = Math.hypot(x, y);
    const away = Math.abs(x * (point.y - before.y) - y * (point.x - before.x)) / length;
    const along = (x * (point.x - before.x) + y * (point.y - before.y)) / length;
    if (!isStraight || !(away < FLAT && along > 0 && along < length)) kept.push(point);
  }
  return kept;
}

/** Null for what this version does not write: neither lines nor cubic curves, or no real place. */
function pathOfSegments(paths: ReadonlyArray<Path>): DesignPath | null {
  const made: Array<{ points: Array<DesignPathPoint>; closed: true }> = [];
  for (const segments of paths) {
    let last: readonly [number, number] | null = null;
    let points: Array<DesignPathPoint> = [];
    const finish = () => {
      const [first] = points;
      const end = points.at(-1);
      if (first !== undefined && end !== undefined && points.length > 2) {
        points.pop();
        points[0] = { ...first, in: end.in };
        made.push({ points: withoutIdle(points), closed: true });
      }
      points = [];
    };
    for (const segment of segments) {
      const [kind, from] = segment;
      if (kind !== "L" && kind !== "C") return null;
      const to = kind === "L" ? segment[2] : segment[4];
      if (![...from, ...to].every(Number.isFinite)) return null;
      if (last === null || last[0] !== from[0] || last[1] !== from[1]) {
        finish();
        points.push({ x: from[0], y: from[1], in: null, out: null });
      }
      let handle: DesignPathPoint["in"] = null;
      if (kind === "C") {
        const [, , leaving, coming] = segment;
        if (![...leaving, ...coming].every(Number.isFinite)) return null;
        points[points.length - 1] = {
          ...points.at(-1)!,
          out: { x: leaving[0], y: leaving[1] },
        };
        handle = { x: coming[0], y: coming[1] };
      }
      points.push({ x: to[0], y: to[1], in: handle, out: null });
      last = to;
    }
    finish();
  }
  return made;
}

/** One for each operation asked for, worked out in one go. The first area is the one at the back. */
export function combineDesignAreas(
  areas: ReadonlyArray<DesignArea>,
  operations: ReadonlyArray<DesignCombineOperation>,
): ReadonlyArray<DesignCombined> {
  const all = areas.flatMap(({ path }) => path);
  const around = designPathBounds(all);
  if (around === null) {
    return operations.map(() => ({ ...NOTHING_MADE, hasFailed: false, isPending: false }));
  }
  if (pointsIn(all) > DESIGN_LIMITS.combinedPoints) return operations.map(() => FAILED);
  const edges = edgesOf(all);
  if (isTangled(edges, around) || crossesTooOften(edges)) return operations.map(() => FAILED);
  try {
    const made = new PathBoolean(
      areas.map(({ path, isEvenOdd }) => ({
        path: edgesOf(path).map(segmentOf),
        fillRule: isEvenOdd ? FillRule.EvenOdd : FillRule.NonZero,
      })),
    );
    return operations.map((operation) => {
      const path = pathOfSegments(made.get(OPERATIONS[operation]));
      return path === null
        ? FAILED
        : { path, bounds: designPathBounds(path), around, hasFailed: false, isPending: false };
    });
  } catch {
    return operations.map(() => FAILED);
  }
}

/** A shape in a combination, and what it makes itself when it is one too. */
export interface CombinedShape {
  readonly shape: Pick<DesignElement, "type" | "props">;
  readonly made: DesignCombined | null;
}

/**
 * What a combination makes with each of `operations`, of the shapes it holds from the back to the
 * front. One that holds another that could not be worked out cannot be either.
 */
export function combineDesignShapes(
  held: ReadonlyArray<CombinedShape>,
  operations: ReadonlyArray<DesignCombineOperation>,
): ReadonlyArray<DesignCombined> {
  // A hidden one is left out, whatever it makes.
  const within = held.flatMap(({ shape, made }) =>
    made === null || shape.props.hidden === true ? [] : [made],
  );
  if (within.some(({ hasFailed }) => hasFailed)) return operations.map(() => FAILED);
  if (within.some(({ isPending }) => isPending)) return operations.map(() => PENDING);
  // Before any path is read, which takes time too.
  const letters = held.reduce(
    (sum, { shape: { props } }) => sum + (typeof props.data === "string" ? props.data.length : 0),
    0,
  );
  if (held.length > DESIGN_LIMITS.combinedShapes || letters > DESIGN_LIMITS.pathLength) {
    return operations.map(() => FAILED);
  }
  return combineDesignAreas(
    held.flatMap(({ shape, made }) => designAreaOf(shape, made) ?? []),
    operations,
  );
}

/** Says when `duration`, in milliseconds, is over. */
export const combineTime = (duration: number): (() => boolean) => {
  const end = performance.now() + duration;
  return () => performance.now() >= end;
};

/**
 * Works out what a combination makes, once for the same shapes: the copies of a component share the
 * settings of what it holds. When `isOver` says so before it starts, the result is pending, and it is
 * worked out when it is asked for again.
 */
export function combineMemory() {
  type Known = { readonly held: ReadonlyArray<CombinedShape>; readonly made: DesignCombined };
  const known = new WeakMap<DesignProps, Map<DesignCombineOperation, Known>>();
  return (
    held: ReadonlyArray<CombinedShape>,
    operation: DesignCombineOperation,
    isOver: () => boolean,
  ): DesignCombined => {
    const [back] = held;
    if (back === undefined) return combineDesignShapes(held, [operation])[0]!;
    const ways = known.get(back.shape.props) ?? new Map<DesignCombineOperation, Known>();
    const before = ways.get(operation);
    const isSame =
      before?.held.length === held.length &&
      before.held.every(({ shape, made }, index) => {
        const now = held[index]!;
        return (
          shape.type === now.shape.type && shape.props === now.shape.props && made === now.made
        );
      });
    if (isSame) return before.made;
    if (isOver()) return PENDING;
    const [made] = combineDesignShapes(held, [operation]);
    if (made!.isPending) return PENDING;
    ways.set(operation, { held, made: made! });
    known.set(back.shape.props, ways);
    return made!;
  };
}

/** The box of a combination, which says what it turns around. */
export function combinationBox(props: DesignProps, { around }: DesignCombined) {
  return {
    x: numberOr(props.x, 0),
    y: numberOr(props.y, 0),
    width: numberOr(props.width, around === null ? 0 : Math.max(0, around.x + around.width)),
    height: numberOr(props.height, around === null ? 0 : Math.max(0, around.y + around.height)),
    rotation: numberOr(props.rotation, 0),
  };
}

/** What a combination takes from the shape at the back, the one that others are taken out of. */
export const COMBINED_LOOKS = ["fills", "strokes", "effects", "opacity", "blend"] as const;

/** What each result is written as, for all the copies that have it. */
const writtenResults = new WeakMap<DesignCombined, ReturnType<typeof writtenDesignPath>>();

/** What looks the same as a combination, in its place: a path, or a group of shapes left as they are. */
export function combinedAs(element: DesignElement, result: DesignCombined): DesignElement {
  const { operation: _, ...looks } = element.props;
  if (!isCombined(result)) {
    // The shapes still have their own looks.
    const place = Object.entries(looks).filter(
      ([name]) => !COMBINED_LOOKS.some((look) => look === name),
    );
    return { ...element, type: "group", props: Object.fromEntries(place) };
  }
  const written = writtenResults.get(result) ?? writtenDesignPath(result.path);
  writtenResults.set(result, written);
  const box = combinationBox(element.props, result);
  return {
    ...element,
    type: "path",
    props: { ...looks, ...fittedDesignPath(result.path, box, written), fillRule: "evenodd" },
  };
}

/**
 * The elements with a path in the place of each combination and of all it holds, for an app that does
 * not know them. Those that `isOver` left no time for are groups: with the same `combine`, another go
 * has them.
 */
export function withoutCombinations(
  elements: ReadonlyArray<DesignElement>,
  combine: ReturnType<typeof combineMemory>,
  isOver: () => boolean,
): { readonly drawn: ReadonlyArray<DesignElement>; readonly isPending: boolean } {
  if (!elements.some(({ type }) => type === "combination")) {
    return { drawn: elements, isPending: false };
  }
  const held = new Map<string, Array<DesignElement>>();
  for (const element of elements) {
    if (element.parentId === null) continue;
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element]);
    else siblings.push(element);
  }
  const results = new Map<string, DesignCombined>();
  const resultOf = ({ id, props }: DesignElement): DesignCombined => {
    const before = results.get(id);
    if (before !== undefined) return before;
    const shapes = [...(held.get(id) ?? [])]
      .sort(compareDesignSiblings)
      .map((shape) => ({ shape, made: shape.type === "combination" ? resultOf(shape) : null }));
    const result = combine(shapes, combineOperationOf(props), isOver);
    results.set(id, result);
    return result;
  };
  const gone = new Set<string>();
  const leaveOut = (id: string) => {
    for (const shape of held.get(id) ?? []) {
      if (gone.has(shape.id)) continue;
      gone.add(shape.id);
      leaveOut(shape.id);
    }
  };
  const drawn = elements.map((element) => {
    if (element.type !== "combination") return element;
    const result = resultOf(element);
    if (isCombined(result)) leaveOut(element.id);
    return combinedAs(element, result);
  });
  return {
    drawn: drawn.filter(({ id }) => !gone.has(id)),
    isPending: [...results.values()].some(({ isPending }) => isPending),
  };
}
