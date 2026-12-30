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
  /** The shapes could not be combined: `path` is all of them, as they are. */
  readonly hasFailed: boolean;
}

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
/** What one point takes to be combined, in pairs looked at. */
const POINT_WORK = 500;
/** What a combination takes whatever it holds, in crossings. */
const COST = 4;

/** What is left to spend on combinations. Each one takes its part, also when it is given up. */
export interface CombineBudget {
  /** How often curves may cross. */
  crossings: number;
  /** Pairs of steps that may be looked at. */
  work: number;
  /** Points that may be read, or carried from a combination to the one around it. */
  points: number;
}
/** For one combination, for all of a file on the server, or for a page on the screen. */
export const combineBudget = (what: "one" | "file" | "page"): CombineBudget => {
  const times = what === "page" ? 4 : 1;
  return {
    crossings: times * DESIGN_LIMITS.combinedCrossings,
    work: what === "one" ? 2 * MOST_LOOKS : times * 5 * MOST_LOOKS,
    points: times * 100_000,
  };
};

/**
 * How often the curves cross: the time to combine them goes by that, and not by how many there are. The
 * count is given up, as too high, past what is left of `budget`.
 */
function crossingsOf(curves: ReadonlyArray<DesignCurve>, budget: CombineBudget): number {
  const most = Math.min(budget.crossings, DESIGN_LIMITS.combinedCrossings);
  const mostLooks = Math.min(budget.work, MOST_LOOKS);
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
      budget.work--;
      if (++looks > mostLooks) return Number.POSITIVE_INFINITY;
      if (Math.max(from.y, to.y) < Math.min(other.from.y, other.to.y)) continue;
      if (Math.max(other.from.y, other.to.y) < Math.min(from.y, to.y)) continue;
      // One goes on from the other. Two that have both ends in common are one over the other.
      if (isAt(from, other.from) !== isAt(to, other.to) || isAt(from, other.to)) continue;
      if (isAt(to, other.from) || side(other.from) * side(other.to) > 0) continue;
      const [wide, tall] = [other.to.x - other.from.x, other.to.y - other.from.y];
      const start = wide * (from.y - other.from.y) - tall * (from.x - other.from.x);
      const end = wide * (to.y - other.from.y) - tall * (to.x - other.from.x);
      if (start * end <= 0 && ++crossings > most) return Number.POSITIVE_INFINITY;
    }
  }
  return crossings;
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

/**
 * One for each operation asked for, worked out in one go. The first area is the one at the back.
 * `budget` says what is left of it.
 */
export function combineDesignAreas(
  areas: ReadonlyArray<DesignArea>,
  operations: ReadonlyArray<DesignCombineOperation>,
  budget: CombineBudget = combineBudget("one"),
): ReadonlyArray<DesignCombined> {
  const all = areas.flatMap(({ path }) => path);
  const around = designPathBounds(all);
  const failed: DesignCombined = { path: all, bounds: around, around, hasFailed: true };
  if (around === null) return operations.map(() => ({ ...failed, hasFailed: false }));
  const count = pointsIn(all);
  const isLarge =
    areas.length > DESIGN_LIMITS.combinedShapes || count > DESIGN_LIMITS.combinedPoints;
  // Before anything is counted: with nothing left, the count itself would take the time.
  if (isLarge || budget.crossings <= 0 || budget.work < count * POINT_WORK) {
    return operations.map(() => failed);
  }
  budget.work -= count * POINT_WORK;
  const crossings = crossingsOf(edgesOf(all), budget);
  if (crossings > budget.crossings) return operations.map(() => failed);
  budget.crossings -= crossings + COST;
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
        ? failed
        : { path, bounds: designPathBounds(path), around, hasFailed: false };
    });
  } catch {
    return operations.map(() => failed);
  }
}

/** A shape in a combination, and what it makes itself when it is one too. */
export interface CombinedShape {
  readonly shape: Pick<DesignElement, "type" | "props">;
  readonly made: DesignCombined | null;
}

/** Letters that one point of a path takes at least, or nearly. */
const POINT_LETTERS = 8;
/**
 * The one shape that a combination makes of those it holds, from the back to the front, each with what
 * it makes itself when it is one too. Past the points of `budget`, paths are left out.
 */
export function combineDesignShapes(
  held: ReadonlyArray<CombinedShape>,
  operation: DesignCombineOperation,
  budget: CombineBudget,
): DesignCombined {
  let isWhole = true;
  const areas = held.flatMap(({ shape, made }) => {
    const { data } = shape.props;
    // A path by its letters, before it is read. Other shapes have a few points.
    const letters = typeof data === "string" ? data.length : 0;
    const points = made === null ? letters / POINT_LETTERS : pointsIn(made.path);
    budget.points -= points;
    if (points > 0 && budget.points < 0) {
      isWhole = false;
      return [];
    }
    return designAreaOf(shape, made) ?? [];
  });
  const [combined] = combineDesignAreas(areas, [operation], budget);
  return isWhole ? combined! : { ...combined!, hasFailed: true };
}

/**
 * `combineDesignShapes`, which works out once what the same shapes make: the copies of a component
 * share the settings of what it holds.
 */
export function combineMemory(): typeof combineDesignShapes {
  type Known = { readonly held: ReadonlyArray<CombinedShape>; readonly made: DesignCombined };
  const known = new WeakMap<DesignProps, Map<DesignCombineOperation, Known>>();
  return (held, operation, budget) => {
    const [back] = held;
    if (back === undefined) return combineDesignShapes(held, operation, budget);
    const ways = known.get(back.shape.props) ?? new Map<DesignCombineOperation, Known>();
    known.set(back.shape.props, ways);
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
    const made = combineDesignShapes(held, operation, budget);
    ways.set(operation, { held, made });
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

/** The path that looks the same as a combination, in its place. */
export function combinedPath(element: DesignElement, result: DesignCombined): DesignElement {
  const { operation: _, ...looks } = element.props;
  return {
    ...element,
    type: "path",
    props: {
      ...looks,
      ...fittedDesignPath(result.path, combinationBox(element.props, result)),
      fillRule: result.hasFailed ? "nonzero" : "evenodd",
    },
  };
}

/**
 * The elements with a path in the place of each combination and of all it holds, for an app that does
 * not know them. Past a budget for the whole file, the shapes of the others are left as they are.
 */
export function withoutCombinations(
  elements: ReadonlyArray<DesignElement>,
): ReadonlyArray<DesignElement> {
  if (!elements.some(({ type }) => type === "combination")) return elements;
  const held = new Map<string, Array<DesignElement>>();
  for (const element of elements) {
    if (element.parentId === null) continue;
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element]);
    else siblings.push(element);
  }
  const budget = combineBudget("file");
  const combine = combineMemory();
  const gone = new Set<string>();
  const combined = ({ id, props }: DesignElement): DesignCombined => {
    const shapes = [...(held.get(id) ?? [])].sort(compareDesignSiblings);
    const made = shapes.map((shape) => {
      gone.add(shape.id);
      return { shape, made: shape.type === "combination" ? combined(shape) : null };
    });
    return combine(made, combineOperationOf(props), budget);
  };
  const isInside = new Set(
    elements.flatMap(({ id, type }) => (type === "combination" ? (held.get(id) ?? []) : [])),
  );
  const drawn = elements.map((element) =>
    element.type === "combination" && !isInside.has(element)
      ? combinedPath(element, combined(element))
      : element,
  );
  return drawn.filter(({ id }) => !gone.has(id));
}
