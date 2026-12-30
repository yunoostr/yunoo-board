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

import {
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
/** Steps that the library may take for one combination: less than a fifth of a second. */
const MOST_STEPS = 3_000_000;

/** How large the library works out a drawing at least. It cuts curves in pieces of one size. */
const WORKED_SIZE = 50;
/** Larger ones are made smaller, by a power of two so that no place is rounded. */
const scaleOf = ({ width, height }: Rect) =>
  Math.min(1, 2 ** -Math.floor(Math.log2(Math.max(width, height) / WORKED_SIZE)));
const scaledBy = (scale: number) => (path: DesignPath) =>
  scale === 1 ? path : mapDesignPath(path, ({ x, y }) => ({ x: x * scale, y: y * scale }));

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
  const scale = scaleOf(around);
  try {
    const made = new PathBoolean(
      areas.map(({ path, isEvenOdd }) => ({
        path: edgesOf(scaledBy(scale)(path)).map(segmentOf),
        fillRule: isEvenOdd ? FillRule.EvenOdd : FillRule.NonZero,
      })),
      MOST_STEPS,
    );
    return operations.map((operation) => {
      const worked = pathOfSegments(made.get(OPERATIONS[operation]));
      if (worked === null) return FAILED;
      const path = scaledBy(1 / scale)(worked);
      return { path, bounds: designPathBounds(path), around, hasFailed: false, isPending: false };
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

/** The settings that change the inside of a shape. Its colors do not. */
const OUTLINE = [
  "x",
  "y",
  "width",
  "height",
  "rotation",
  "corners",
  "sides",
  "points",
  "innerRadius",
  "data",
  "fillRule",
  "hidden",
] as const;

/**
 * Works out what a combination makes, once for all that have the same outlines: the copies of a
 * component, whatever their colors. A result is kept for as long as something has it. When `isOver`
 * says so before it starts, it is pending, and is worked out when it is asked for again.
 */
export function combineMemory() {
  const known = new Map<string, WeakRef<DesignCombined>>();
  const forgotten = new FinalizationRegistry<string>((key) => {
    if (known.get(key)?.deref() === undefined) known.delete(key);
  });
  const names = new WeakMap<DesignCombined, number>();
  let named = 0;
  const nameOf = (made: DesignCombined) => {
    const name = names.get(made) ?? ++named;
    names.set(made, name);
    return name;
  };
  return (
    held: ReadonlyArray<CombinedShape>,
    operation: DesignCombineOperation,
    isOver: () => boolean,
  ): DesignCombined => {
    if (held.some(({ made }) => made?.isPending === true)) return PENDING;
    const key = JSON.stringify([
      operation,
      ...held.map(({ shape: { type, props }, made }) => [
        made === null ? type : nameOf(made),
        ...OUTLINE.map((setting) => props[setting]),
      ]),
    ]);
    const before = known.get(key)?.deref();
    if (before !== undefined) return before;
    if (isOver()) return PENDING;
    // One of its own, also when it failed: it is forgotten with what has it.
    const made = { ...combineDesignShapes(held, [operation])[0]! };
    known.set(key, new WeakRef(made));
    forgotten.register(made, key);
    return made;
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

/** The shapes as they are, with their own looks and not those of the combination. */
function asGroup(element: DesignElement): DesignElement {
  const { operation: _, ...settings } = element.props;
  const place = Object.entries(settings).filter(
    ([name]) => !COMBINED_LOOKS.some((look) => look === name),
  );
  return { ...element, type: "group", props: Object.fromEntries(place) };
}

/** What looks the same as a combination, in its place: a path, or a group of shapes left as they are. */
export function combinedAs(element: DesignElement, result: DesignCombined): DesignElement {
  if (!isCombined(result)) return asGroup(element);
  const { operation: _, ...looks } = element.props;
  const written = writtenResults.get(result) ?? writtenDesignPath(result.path);
  writtenResults.set(result, written);
  const box = combinationBox(element.props, result);
  return {
    ...element,
    type: "path",
    props: { ...looks, ...fittedDesignPath(result.path, box, written), fillRule: "evenodd" },
  };
}

/** The elements with a group in the place of each combination, for an app that does not know them. */
export const withoutCombinations = (
  elements: ReadonlyArray<DesignElement>,
): ReadonlyArray<DesignElement> =>
  elements.map((element) => (element.type === "combination" ? asGroup(element) : element));
