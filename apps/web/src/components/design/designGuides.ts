/**
 * The guides of a gesture: what is moved or resized stops at the edges and the middles of what is
 * around it. All of it is worked out in the space of what holds it, so a turned frame has guides too.
 */
import { isRoutedLine } from "@yunoo/shared/designArrows";
import { isDesignGroup } from "@yunoo/shared/designElement";

import {
  type DesignPlace,
  type DesignSpace,
  intoSpace,
  PAGE_SPACE,
  uprightAround,
} from "./designGeometry";
import { type DesignNode, type DesignTree, isInside, outlinePlace, spaceOf } from "./designTree";
import { type DesignPoint, type DesignRect, touches } from "./designView";

type Axis = "x" | "y";
const LENGTH = { x: "width", y: "height" } as const;
const ACROSS = { x: "y", y: "x" } as const;

/** How a gesture meets guides. */
export interface DesignSnap {
  /** From how far a guide holds, in units of the page. 0 for a gesture without guides. */
  readonly reach: number;
  /** The part of the page on screen: nothing stops at what cannot be seen. */
  readonly seen: DesignRect;
}

/** A line along one axis, from `from` to `to`. `at` is where it is on the other one. */
export interface DesignGuide {
  readonly along: Axis;
  readonly at: number;
  readonly from: number;
  readonly to: number;
}
export interface DesignGuides {
  readonly space: DesignSpace;
  readonly lines: ReadonlyArray<DesignGuide>;
  /** The room between the element and its neighbours on a line. */
  readonly gaps: ReadonlyArray<DesignGuide>;
}

/** What a gesture can stop at. */
export interface DesignSurroundings {
  readonly space: DesignSpace;
  readonly rects: ReadonlyArray<DesignRect>;
  /** The inside of the frame they are in, or null on the page itself. */
  readonly frame: DesignRect | null;
}

/** The upright rectangle around a place, as it is seen from `space`. */
export const rectIn = (space: DesignSpace, place: DesignPlace): DesignRect =>
  uprightAround({
    ...place,
    middle: intoSpace(space, place.middle),
    angle: place.angle - space.angle,
  });

/** What is around `moving` in `holder`. A group is seen through: its frame has the guides. */
export function surroundingsOf(
  tree: DesignTree,
  holder: string,
  moving: ReadonlyArray<string>,
  seen: DesignRect,
): DesignSurroundings {
  let frame = tree.nodes.get(holder);
  while (frame !== undefined && isDesignGroup(frame.element.type))
    frame = tree.nodes.get(frame.element.parentId ?? "");
  const space = frame === undefined ? PAGE_SPACE : spaceOf(tree, frame.element.id);
  const isMoving = new Set(moving);
  const around = (nodes: ReadonlyArray<DesignNode>): ReadonlyArray<DesignNode> =>
    nodes.flatMap((node) => {
      const { id, type, props } = node.element;
      if (isMoving.has(id) || props.hidden === true || isRoutedLine(node.element)) return [];
      // The group that holds what is moved changes with it.
      const isAround = isDesignGroup(type) && moving.some((each) => isInside(tree, each, id));
      return isAround ? around(node.children) : [node];
    });
  return {
    space,
    rects: around(frame?.children ?? tree.top)
      .map((node) => outlinePlace(tree, node))
      .filter((place) => touches(seen, uprightAround(place)))
      .map((place) => rectIn(space, place)),
    frame:
      frame === undefined ? null : { x: 0, y: 0, width: frame.box.width, height: frame.box.height },
  };
}

/** The start, the middle and the end of a rectangle along an axis. */
const linesOf = (rect: DesignRect, axis: Axis) => {
  const [start, length] = [rect[axis], rect[LENGTH[axis]]];
  return [start, start + length / 2, start + length] as const;
};

const all = ({ rects, frame }: DesignSurroundings) => (frame === null ? rects : [...rects, frame]);

const closest = (steps: Iterable<number>, reach: number): number | null => {
  let best: number | null = null;
  for (const step of steps) {
    if (Math.abs(step) <= reach && (best === null || Math.abs(step) < Math.abs(best))) best = step;
  }
  return best;
};

/** How much further `rect` goes along an axis to be in line: an edge with an edge, or both middles. */
export function stepToGuide(
  around: DesignSurroundings,
  rect: DesignRect,
  axis: Axis,
  reach: number,
): number | null {
  const [start, middle, end] = linesOf(rect, axis);
  return closest(
    all(around).flatMap((other) => {
      const [from, center, to] = linesOf(other, axis);
      return [from - start, to - start, from - end, to - end, center - middle];
    }),
    reach,
  );
}

/** Where an edge that is pulled to `at` stops: at another edge, or a middle. */
export function edgeAtGuide(
  around: DesignSurroundings,
  at: number,
  axis: Axis,
  reach: number,
): number | null {
  const step = closest(
    all(around).flatMap((other) => linesOf(other, axis).map((line) => line - at)),
    reach,
  );
  return step === null ? null : at + step;
}

/** Two lengths that are the same but for the rounding of what is saved. */
const SAME = 0.01;
const isSame = (one: number, other: number) => Math.abs(one - other) <= SAME;

/**
 * The guides that `rect` is on, with the room to what is next to it on each. `sides` are its lines
 * that count, for each axis: the start, the middle, the end.
 */
export function guidesOf(
  around: DesignSurroundings,
  rect: DesignRect,
  sides: { readonly x: ReadonlyArray<number>; readonly y: ReadonlyArray<number> } = {
    x: [1, 0, 2],
    y: [1, 0, 2],
  },
): DesignGuides {
  const lines: Array<DesignGuide> = [];
  const gaps: Array<DesignGuide> = [];
  for (const axis of ["x", "y"] as const) {
    const along = ACROSS[axis];
    const length = LENGTH[along];
    const [start, end] = [rect[along], rect[along] + rect[length]];
    let isMeasured = false;
    for (const side of sides[axis]) {
      const at = linesOf(rect, axis)[side]!;
      const met = all(around).filter((other) => linesOf(other, axis).some((l) => isSame(l, at)));
      if (met.length === 0) continue;
      const ends = [rect, ...met].flatMap((other) => [other[along], other[along] + other[length]]);
      if (!isMeasured) {
        // Once for each axis: the lines of one element have the same neighbours or nearly.
        isMeasured = true;
        const { frame } = around;
        const onLine = around.rects.filter(
          (other) => other[axis] <= at + SAME && other[axis] + other[LENGTH[axis]] >= at - SAME,
        );
        const before = onLine.map((other) => other[along] + other[length]);
        const after = onLine.map((other) => other[along]);
        if (frame !== null) {
          before.push(frame[along]);
          after.push(frame[along] + frame[length]);
        }
        const from = Math.max(...before.filter((edge) => edge <= start + SAME));
        const to = Math.min(...after.filter((edge) => edge >= end - SAME));
        if (Number.isFinite(from) && start - from > SAME) {
          gaps.push({ along, at, from, to: start });
          ends.push(from);
        }
        if (Number.isFinite(to) && to - end > SAME) {
          gaps.push({ along, at, from: end, to });
          ends.push(to);
        }
      }
      lines.push({ along, at, from: Math.min(...ends), to: Math.max(...ends) });
    }
  }
  return { space: around.space, lines, gaps };
}

/** A point of a guide, on the page's own axes before its space is turned. */
export const guidePoint = ({ along, at }: DesignGuide, value: number): DesignPoint =>
  along === "x" ? { x: value, y: at } : { x: at, y: value };
