/** Where an element that a hand holds goes in a frame that lays out what it holds. */
import { autoLayoutOf } from "@yunoo/shared/designLayout";

import { type DesignPlace, intoSpace, middleOf, movedPlace, ontoPage } from "../designGeometry";
import { type DesignNode, type DesignTree, placeOf, spaceOf } from "../designTree";
import type { DesignPoint, DesignRect } from "../designView";
import { type LaidOut, laidOutIn, lineEdges, linesOf, rectInFrame } from "./layoutLines";

/** What is seen while the hand holds it: the others have made room, and it is not there yet. */
export interface DesignLanding {
  /** Where it will be, across the way the frame goes. */
  readonly line: { readonly from: DesignPoint; readonly to: DesignPoint };
  /** What is held, where the hand has it. */
  readonly held: ReadonlyArray<{ readonly node: DesignNode; readonly place: DesignPlace }>;
  /** Around all that is held. */
  readonly around: DesignPlace;
}

/**
 * The index in `holder`, among all it holds but `moving`, for what is held at `point` of the page.
 * It is worked out on the places from before the drag: the others move aside meanwhile, and what
 * they do must not change where it goes.
 */
export function layoutIndexAt(
  tree: DesignTree,
  holder: string,
  moving: ReadonlyArray<string>,
  point: DesignPoint,
): number {
  const node = tree.nodes.get(holder);
  const layout = autoLayoutOf(node?.element);
  if (node === undefined || layout === null) return 0;
  const { x, y } = intoSpace(spaceOf(tree, holder), point);
  const shown = laidOutIn(node);
  const isPast = ({ rect }: LaidOut) =>
    layout.direction === "row" ? middleOf(rect).x < x : middleOf(rect).y < y;
  let next: LaidOut | undefined;
  if (layout.wrap) {
    const farFrom = (line: ReadonlyArray<LaidOut>) => {
      const { top, bottom } = lineEdges(line);
      return Math.max(top - y, y - bottom);
    };
    const line = linesOf(shown).reduce<ReadonlyArray<LaidOut>>(
      (best, each) => (best.length === 0 || farFrom(each) < farFrom(best) ? each : best),
      [],
    );
    const after = shown.slice(shown.indexOf(line.at(-1)!) + 1);
    next = [...line.filter((each) => !isPast(each)), ...after].find(
      ({ id }) => !moving.includes(id),
    );
  } else next = shown.find((each) => !moving.includes(each.id) && !isPast(each));
  const others = node.children.filter(({ element }) => !moving.includes(element.id));
  return next === undefined
    ? others.length
    : others.findIndex(({ element }) => element.id === next.id);
}

/** Whether `ids` are already there, one after the other. */
export const isAtIndex = (
  tree: DesignTree,
  holder: string,
  ids: ReadonlyArray<string>,
  index: number,
): boolean => {
  const held = (tree.nodes.get(holder)?.children ?? []).map(({ element }) => String(element.id));
  return ids.every((id, each) => held[index + each] === id);
};

/** `after` is the drawing once `nodes` are let go in `holder`, and `by` how far the hand went. */
export function landingIn(
  tree: DesignTree,
  after: DesignTree,
  holder: string,
  nodes: ReadonlyArray<DesignNode>,
  by: DesignPoint,
): Omit<DesignLanding, "around"> | null {
  const frame = after.nodes.get(holder);
  const layout = autoLayoutOf(frame?.element);
  const slots = nodes.flatMap(({ element }) => {
    const node = after.nodes.get(element.id);
    return node?.element.parentId === holder ? [rectInFrame(node)] : [];
  });
  const [first] = slots;
  if (frame === undefined || layout === null || first === undefined) return null;
  const isRow = layout.direction === "row";
  const { padding } = layout;
  // In the middle of the room that is made. On one line, as long as the frame is wide inside.
  const rect: DesignRect = layout.wrap
    ? first
    : {
        x: isRow ? first.x : padding.left,
        y: isRow ? padding.top : first.y,
        width: isRow ? first.width : frame.box.width - padding.left - padding.right,
        height: isRow ? frame.box.height - padding.top - padding.bottom : first.height,
      };
  const middle = middleOf(rect);
  const space = spaceOf(after, holder);
  const [from, to] = isRow
    ? [
        { x: middle.x, y: rect.y },
        { x: middle.x, y: rect.y + rect.height },
      ]
    : [
        { x: rect.x, y: middle.y },
        { x: rect.x + rect.width, y: middle.y },
      ];
  return {
    line: { from: ontoPage(space, from), to: ontoPage(space, to) },
    held: nodes.map((node) => ({ node, place: movedPlace(placeOf(tree, node), by) })),
  };
}
