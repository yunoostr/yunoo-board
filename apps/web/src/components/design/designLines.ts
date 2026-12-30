/**
 * Lines whose ends hang on elements, as a hand makes them and as other changes leave them. Where such
 * a line goes is in `designTree`, and never in an operation: moving a box says nothing of its arrows.
 */
import {
  DESIGN_LIMITS,
  type DesignElement,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import { isDesignCopy, readCopyPart } from "@yunoo/shared/designCopies";
import { isAttachedLine } from "@yunoo/shared/designArrows";
import { canHoldDesign } from "@yunoo/shared/designElement";
import { designFormatOf } from "@yunoo/shared/designLibrary";
import { isDesignNote } from "@yunoo/shared/designNotes";

import { type DesignDrawing, draw, placeAll, updateOf } from "./designChanges";
import { type DesignPlace, lineEndAt, lineEnds, linePlace, shareOfPoint } from "./designGeometry";
import {
  type DesignNode,
  type DesignTree,
  holderAt,
  isInside,
  isLocked,
  lineHolds,
  nodesAt,
  placeOf,
} from "./designTree";
import type { DesignPoint } from "./designView";

type Operations = ReadonlyArray<DesignOperation>;

/** How far from a thin or tiny element an end still takes it, in units of the page. */
const REACH = 4;

/** The closest element that holds both, and may hold a line: a combination takes none. */
function holderOfBoth(tree: DesignTree, one: string, other: string): string {
  for (let at: string | null = one; at !== null && at !== tree.page;) {
    const element: DesignElement | undefined = tree.nodes.get(at)?.element;
    if (canHoldDesign(element?.type ?? "", "line") && isInside(tree, other, at)) return at;
    at = element?.parentId ?? null;
  }
  return tree.page;
}

/**
 * What an end that is put at `point` hangs on: the box there, and words only when they are on none.
 * Not one that the other end is in too, as the frame that both are drawn in.
 */
function targetAt(tree: DesignTree, point: DesignPoint, other: DesignPoint): DesignNode | null {
  const isWords = ({ element }: DesignNode) => element.type === "text" && !isDesignNote(element);
  const isLine = ({ element }: DesignNode) => element.type === "line";
  const all = nodesAt(tree.top, point, REACH, { skips: isLine });
  const last = all.at(-1);
  const boxes =
    last !== undefined && isWords(last)
      ? nodesAt(tree.top, point, REACH, { skips: (node) => isLine(node) || isWords(node) })
      : all;
  for (const path of [boxes, all]) {
    // A copy is one thing: its parts are not in the file. So are a combination and a mask.
    const isWhole = ({ element }: DesignNode) =>
      isDesignCopy(element) || designFormatOf(element.type) === 4;
    const node = path.find(isWhole) ?? path.at(-1);
    if (node === undefined || readCopyPart(node.element.id) !== null) continue;
    const { x, y } = shareOfPoint(placeOf(tree, node), other);
    if (x < 0 || x > 1 || y < 0 || y > 1) return node;
  }
  return null;
}

/** What both ends of a line hang on once it is drawn, and what holds it then. */
function attachedAt(tree: DesignTree, start: DesignPoint, end: DesignPoint) {
  const [from, to] = [targetAt(tree, start, end), targetAt(tree, end, start)];
  const holderFor = (target: DesignNode | null, point: DesignPoint) =>
    target === null ? holderAt(tree, point) : (target.element.parentId ?? tree.page);
  return {
    from: from?.element.id,
    to: to?.element.id,
    holder: holderOfBoth(tree, holderFor(from, start), holderFor(to, end)),
  };
}

/** A line or an arrow that hangs on what it is drawn from and to. */
export function drawAttached(tree: DesignTree, holder: string, drawing: DesignDrawing): Operations {
  if (drawing.to === null || (drawing.tool !== "line" && drawing.tool !== "arrow")) {
    return draw(tree, holder, drawing);
  }
  const { from, to, holder: both } = attachedAt(tree, drawing.from, drawing.to);
  if (from === undefined && to === undefined) return draw(tree, holder, drawing);
  return draw(tree, both, drawing).map((operation) =>
    operation.type === "create"
      ? {
          ...operation,
          props: { ...operation.props, ...(from && { from }), ...(to && { to }) },
        }
      : operation,
  );
}

/**
 * One end of a line dragged to `point`. It hangs on what is there, or on nothing any more when
 * `isFree` or when there is nothing.
 */
export function pullEnd(
  tree: DesignTree,
  node: DesignNode,
  end: "start" | "end",
  { point, straight, isFree }: { point: DesignPoint; straight: boolean; isFree: boolean },
): Operations {
  const ends = lineEnds(placeOf(tree, node));
  const still = end === "start" ? ends.end : ends.start;
  const to = lineEndAt(still, point, straight);
  const place = end === "start" ? linePlace(to, still) : linePlace(still, to);
  const { id, parentId, props } = node.element;
  const setting = end === "start" ? "from" : "to";
  const other = lineHolds(tree, node.element)[end === "start" ? "to" : "from"];
  const seen = other === null ? still : placeOf(tree, other).middle;
  const target = isFree ? null : targetAt(tree, point, seen);
  if (place.width < 1 && target === null) return [];
  const own = parentId ?? tree.page;
  const hold = (each: DesignNode | null, at: DesignPoint) =>
    each === null ? holderAt(tree, at) : (each.element.parentId ?? tree.page);
  const holder =
    target === null && other === null
      ? own
      : holderOfBoth(tree, hold(target, to), hold(other, still));
  const more: DesignProps =
    target === null
      ? typeof props[setting] === "string"
        ? { [setting]: null }
        : {}
      : { [setting]: target.element.id };
  return placeAll(tree, [{ id, place, holder, more }]);
}

/** Every line of the page with an end that hangs on something, but for the parts of copies. */
const attachedLines = (tree: DesignTree): ReadonlyArray<DesignNode> =>
  [...tree.nodes.values()].filter(
    ({ element }) => isAttachedLine(element) && readCopyPart(element.id) === null,
  );

/** Where a line is now, for when nothing holds an end any more. */
const savedBox = ({ box: { x, y, width, rotation } }: DesignNode): DesignProps => ({
  x,
  y,
  width,
  rotation: rotation === 0 ? null : rotation,
});

/**
 * What the lines say that stay when elements are deleted: they are where they were, and hang on them
 * again once these are back. `others` is how many operations go with these: past what one change takes,
 * the last lines say nothing, rather than nothing being deleted.
 */
export function leftWhere(
  tree: DesignTree,
  isGone: (id: string) => boolean,
  others = 1,
): Operations {
  const left = attachedLines(tree).flatMap((node) => {
    const { from, to } = lineHolds(tree, node.element);
    const isLeft = [from, to].some((target) => target !== null && isGone(target.element.id));
    if (!isLeft || isGone(node.element.id) || isLocked(tree, node.element.id)) return [];
    return [updateOf(node.element, savedBox(node))];
  });
  return left.slice(0, Math.max(0, DESIGN_LIMITS.operations - others));
}

/**
 * What the lines say that hang on `gone` or on what is in it, when `id` takes its place: they go on to
 * that. One between two things in it stays where it was.
 */
export function goingOnTo(tree: DesignTree, gone: string, id: string): Operations {
  return attachedLines(tree).flatMap((node) => {
    if (isLocked(tree, node.element.id)) return [];
    const { from, to } = lineHolds(tree, node.element);
    const [isFrom, isTo] = [from, to].map(
      (target) => target !== null && isInside(tree, target.element.id, gone),
    );
    if (!isFrom && !isTo) return [];
    return [
      updateOf(
        node.element,
        isFrom && isTo ? savedBox(node) : { ...(isFrom && { from: id }), ...(isTo && { to: id }) },
      ),
    ];
  });
}

/**
 * The lines that `moved`, once in another frame, no longer have beside them: they go where both of
 * their ends are, or a frame would cut them. `after` is the drawing with that change.
 */
export function followedInto(
  tree: DesignTree,
  after: DesignTree,
  moved: ReadonlyArray<string>,
): Operations {
  const placed = attachedLines(after).flatMap((node) => {
    const { id, parentId } = node.element;
    const { from, to } = lineHolds(after, node.element);
    if (from === null || to === null || isLocked(tree, id)) return [];
    if (
      ![from, to].some(({ element }) => moved.some((each) => isInside(after, element.id, each)))
    ) {
      return [];
    }
    const holder = holderOfBoth(
      after,
      from.element.parentId ?? after.page,
      to.element.parentId ?? after.page,
    );
    return holder === (parentId ?? after.page) ? [] : [{ id, place: placeOf(after, node), holder }];
  });
  return placed.length === 0 ? [] : placeAll(after, placed);
}

/** Whether both ends hang on something: a hand cannot put such a line elsewhere. */
export const isHeldInPlace = (tree: DesignTree, { element }: DesignNode): boolean => {
  const { from, to } = lineHolds(tree, element);
  return from !== null && to !== null;
};

/** The places of what a line hangs on, to show it while an end is dragged. */
export const heldPlaces = (
  tree: DesignTree,
  node: DesignNode,
): ReadonlyArray<readonly [id: string, place: DesignPlace]> => {
  const { from, to } = lineHolds(tree, node.element);
  return [from, to].flatMap((target) =>
    target === null ? [] : [[target.element.id, placeOf(tree, target)] as const],
  );
};
