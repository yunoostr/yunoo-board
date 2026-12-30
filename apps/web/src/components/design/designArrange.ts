/**
 * What several elements do together. Each change is one batch: it is saved whole, or refused whole
 * when someone else changed one of them.
 *
 * What is locked is left out of every change, and an element that is chosen with what holds it goes
 * with its holder, once.
 */
import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import type { DesignOperation, DesignProps } from "@yunoo/contracts";
import { isInDesignFlow } from "@yunoo/shared/designArrows";
import { isDesignCopy, readCopyPart } from "@yunoo/shared/designCopies";
import { canHoldDesign, isDesignGroup } from "@yunoo/shared/designElement";
import { autoLayoutOf } from "@yunoo/shared/designLayout";

import { type DesignLanding, isAtIndex, landingIn, layoutIndexAt } from "./autolayout/layoutDrag";
import {
  createAll,
  deleteOf,
  type DesignPlaced,
  heldBy,
  placeAll,
  resize,
  scaledPath,
  updateOf,
  withGroupsStill,
} from "./designChanges";
import {
  cornerIn,
  type DesignHandle,
  type DesignPlace,
  type DesignSpace,
  intoSpace,
  movedPlace,
  ontoPage,
  PAGE_SPACE,
  placeIn,
  plainAngle,
  plus,
  pointOf,
  rounded,
  scaledFrom,
  spaceInside,
  turned,
  turnedAround,
  turnedPlace,
  wholeStep,
} from "./designGeometry";
import {
  type DesignGuides,
  type DesignSnap,
  edgeAtGuide,
  guidesOf,
  rectIn,
  stepToGuide,
  surroundingsOf,
} from "./designGuides";
import { followedInto, isHeldInPlace, leftWhere } from "./designLines";
import {
  type DesignNode,
  type DesignTree,
  designTree,
  holderAt,
  isInside,
  isLocked,
  layoutAround,
  outlinePlace,
  placeOf,
  spaceOf,
} from "./designTree";
import { boundsOf, type DesignPoint, type DesignRect } from "./designView";

type Operations = ReadonlyArray<DesignOperation>;
type Ids = ReadonlyArray<string>;
type Nodes = ReadonlyArray<DesignNode>;
type Axis = "x" | "y";
const LENGTH = { x: "width", y: "height" } as const;

const idOf = ({ element }: DesignNode): string => element.id;
const holderOf = (tree: DesignTree, { element }: DesignNode): string =>
  element.parentId ?? tree.page;

/** The chosen elements from back to front, without those that another one of them holds. */
export function outermost(tree: DesignTree, ids: Ids): Nodes {
  const chosen = new Set(ids);
  const isHeld = ({ element }: DesignNode) => {
    for (let at: string | null = element.parentId; at !== null;) {
      if (chosen.has(at)) return true;
      at = tree.nodes.get(at)?.element.parentId ?? null;
    }
    return false;
  };
  // A tree lists what an element holds before it, and siblings from back to front.
  return [...tree.nodes.values()].filter((node) => chosen.has(idOf(node)) && !isHeld(node));
}

/** Those of them that a hand may change. */
export const movable = (tree: DesignTree, ids: Ids): Nodes =>
  outermost(tree, ids).filter((node) => !isLocked(tree, idOf(node)));

/** Those of them that a hand puts somewhere: a line goes where both of its ends hang. */
const placeable = (tree: DesignTree, ids: Ids): Nodes =>
  movable(tree, ids).filter((node) => !isHeldInPlace(tree, node));

/** The space of what holds them all, or the page's when they are in different ones. */
const sharedSpace = (tree: DesignTree, nodes: Nodes): DesignSpace => {
  const holders = new Set(nodes.map((node) => holderOf(tree, node)));
  return holders.size === 1 ? spaceOf(tree, [...holders][0]!) : PAGE_SPACE;
};
const rectsIn = (tree: DesignTree, space: DesignSpace, nodes: Nodes) =>
  nodes.map((node) => rectIn(space, outlinePlace(tree, node)));

/** The box around elements: an element's own, or one along the sides of what holds them all. */
export function placeAround(tree: DesignTree, nodes: Nodes): DesignPlace | null {
  const [first, ...others] = nodes;
  if (first === undefined) return null;
  if (others.length === 0) return outlinePlace(tree, first);
  const space = sharedSpace(tree, nodes);
  return placeIn(space, { ...boundsOf(rectsIn(tree, space, nodes))!, rotation: 0 });
}

/** Several elements, or a group: a new size is one for all they hold, drawn larger or smaller. */
export const isDrawnToScale = (nodes: Nodes) =>
  nodes.length > 1 || isDesignGroup(nodes[0]?.element.type ?? "");

/**
 * Whether something they hold is locked, or drawn by a component: they can be moved and turned with
 * it, not resized.
 */
export const holdsLocked = (nodes: Nodes): boolean =>
  nodes.some(
    ({ children }) =>
      children.some(
        ({ element }) => element.props.locked === true || readCopyPart(element.id) !== null,
      ) || holdsLocked(children),
  );

/** The elements with a change, to work out what comes after it in the same batch. */
export const treeAfter = (tree: DesignTree, operations: Operations, isOver?: () => boolean) =>
  designTree(withDesignOperations(elementsOf(tree), operations), tree.page, tree.fonts, isOver);
const elementsOf = (tree: DesignTree): DesignElements =>
  new Map([...tree.nodes].map(([id, { element }]) => [id, element]));
/** One batch names the version each element had before it, whatever its operations do in turn. */
export const asOneBatch = (tree: DesignTree, operations: Operations): Operations =>
  operations.map((operation) =>
    "expectedVersion" in operation
      ? { ...operation, expectedVersion: tree.nodes.get(operation.id)?.element.version ?? 0 }
      : operation,
  );

/** Deletes the groups that `operations` leave with nothing: nobody could choose them any more. */
function withoutEmptied(tree: DesignTree, operations: Operations, seenRevision: number) {
  const after = treeAfter(tree, operations);
  const isEmptied = ({ element, children }: DesignNode): boolean =>
    isDesignGroup(element.type) &&
    children.length > 0 &&
    (after.nodes.get(element.id)?.children ?? []).every(({ element: { id } }) => {
      const before = tree.nodes.get(id);
      return before !== undefined && isEmptied(before);
    });
  const emptied = [...tree.nodes.values()].filter(isEmptied).map(idOf);
  return [
    ...operations,
    ...outermost(tree, emptied)
      .filter((node) => after.nodes.has(idOf(node)))
      .map(({ element }) => deleteOf(element, seenRevision)),
  ];
}

/** Without moving the rest of the groups that hold them, or that take them in. */
const beside = (tree: DesignTree, nodes: Nodes, operations: Operations, into: Ids = []) =>
  withGroupsStill(tree, operations, [
    ...new Set([...nodes.map((node) => holderOf(tree, node)), ...into]),
  ]);

const isLaidOnPage = (tree: DesignTree, { element }: DesignNode) =>
  element.type === "frame" && !isDesignCopy(element) && element.parentId === tree.page;

/** A frame laid on the page and what is in a group keep what holds them. */
const staysPut = (tree: DesignTree, node: DesignNode) =>
  isLaidOnPage(tree, node) ||
  isDesignGroup(tree.nodes.get(holderOf(tree, node))?.element.type ?? "");

export interface DesignGesture {
  readonly operations: Operations;
  readonly guides: DesignGuides | null;
  /** For what goes into a frame that lays out what it holds. */
  readonly landing?: DesignLanding | null;
}

/**
 * Elements that a hand drags `by` this much, holding `lead`. They go where the pointer is once the
 * held one changes frames. A frame laid on the page stays there, so arranging frames never puts one
 * into another, and what is in a group stays in it.
 */
export function moveAll(
  tree: DesignTree,
  ids: Ids,
  lead: string,
  {
    by,
    point,
    straight,
    snap,
  }: {
    readonly by: DesignPoint;
    readonly point: DesignPoint;
    readonly straight: boolean;
    readonly snap: DesignSnap;
  },
): DesignGesture {
  const nodes = movable(tree, ids);
  const held = nodes.find((node) => isInside(tree, lead, idOf(node)));
  if (held === undefined || nodes.every((node) => isHeldInPlace(tree, node))) {
    return { operations: [], guides: null };
  }
  const moving = nodes.map(idOf);
  const stays = (node: DesignNode) => staysPut(tree, node);
  const own = holderOf(tree, held);
  const holder = stays(held) ? own : holderAt(tree, point, moving, held);
  const step = wholeStep(by, straight);
  const isInLayout = autoLayoutOf(tree.nodes.get(holder)?.element) !== null;
  if (!stays(held) && isInLayout && isInDesignFlow(held.element)) {
    return moveInLayout(tree, nodes, { held, holder, point, step });
  }
  const around = surroundingsOf(tree, holder, moving, snap.seen);
  const { space } = around;
  const before = boundsOf(rectsIn(tree, space, nodes))!;
  const local = turned(step, -space.angle);
  const rect = { ...before, x: before.x + local.x, y: before.y + local.y };
  // Kept straight, it stops only along its way, which a turned frame has no guide for.
  const stops = (axis: Axis) =>
    snap.reach > 0 && (!straight || (space.angle === 0 && step[axis] !== 0));
  const x = stops("x") ? stepToGuide(around, rect, "x", snap.reach) : null;
  const y = stops("y") ? stepToGuide(around, rect, "y", snap.reach) : null;
  const total = plus(step, turned({ x: x ?? 0, y: y ?? 0 }, space.angle));
  return {
    operations: beside(
      tree,
      nodes,
      withLines(
        tree,
        moving,
        placeAll(
          tree,
          nodes.map((node) => ({
            id: idOf(node),
            place: movedPlace(placeOf(tree, node), total),
            holder: holder === own || stays(node) ? holderOf(tree, node) : holder,
          })),
        ),
      ),
    ),
    guides:
      snap.reach > 0
        ? guidesOf(around, { ...rect, x: rect.x + (x ?? 0), y: rect.y + (y ?? 0) })
        : null,
  };
}

/** With the lines that hang on what comes into another frame. */
function withLines(tree: DesignTree, moving: Ids, operations: Operations): Operations {
  const comes = operations.some(
    (operation) =>
      operation.type === "move" &&
      operation.parentId !== tree.nodes.get(operation.id)?.element.parentId,
  );
  if (!comes) return operations;
  const followed = followedInto(tree, treeAfter(tree, operations), moving);
  return followed.length === 0 ? operations : asOneBatch(tree, [...operations, ...followed]);
}

/** They take a place among what the frame lays out, and none that a hand chooses. */
function moveInLayout(
  tree: DesignTree,
  nodes: Nodes,
  {
    held,
    holder,
    point,
    step,
  }: {
    readonly held: DesignNode;
    readonly holder: string;
    readonly point: DesignPoint;
    readonly step: DesignPoint;
  },
): DesignGesture {
  const isOwn = holderOf(tree, held) === holder;
  // Each stays in its own frame when the held one does, and hidden ones take no place.
  const [coming, beyond] = [
    nodes.filter((node) => holderOf(tree, node) === holder || (!isOwn && !staysPut(tree, node))),
    nodes.filter((node) => holderOf(tree, node) !== holder && (isOwn || staysPut(tree, node))),
  ];
  const moving = coming.map(idOf);
  // What is in the frame goes by its middle, or it would jump when it is taken near an edge.
  const spot = isOwn ? plus(outlinePlace(tree, held).middle, step) : point;
  const index = layoutIndexAt(tree, holder, moving, spot);
  const placed = (each: Nodes, into?: string) =>
    each.map((node) => ({
      id: idOf(node),
      place: movedPlace(placeOf(tree, node), step),
      holder: into ?? holderOf(tree, node),
    }));
  const operations = beside(
    tree,
    nodes,
    withLines(tree, moving, [
      ...(isAtIndex(tree, holder, moving, index)
        ? []
        : placeAll(tree, placed(coming, holder), index)),
      ...placeAll(tree, placed(beyond)),
    ]),
  );
  const shown = coming.filter(({ element }) => isInDesignFlow(element));
  const landing = landingIn(tree, treeAfter(tree, operations), holder, shown, step);
  const around = placeAround(tree, nodes);
  return {
    operations,
    guides: null,
    landing:
      landing === null || around === null ? null : { ...landing, around: movedPlace(around, step) },
  };
}

/** Elements dragged by a handle of the box around them. */
export function resizeAll(
  tree: DesignTree,
  ids: Ids,
  handle: DesignHandle,
  {
    by,
    keepsShape,
    snap,
  }: { readonly by: DesignPoint; readonly keepsShape: boolean; readonly snap: DesignSnap },
): DesignGesture {
  const nodes = movable(tree, ids);
  const box = placeAround(tree, nodes);
  const [first] = nodes;
  if (box === null || first === undefined) return { operations: [], guides: null };
  const isToScale = isDrawnToScale(nodes);
  if (isToScale && holdsLocked(nodes)) return { operations: [], guides: null };
  const around = surroundingsOf(tree, holderOf(tree, first), nodes.map(idOf), snap.seen);
  // Only a box along the sides of what holds it can stop at a guide.
  const hasGuides = snap.reach > 0 && plainAngle(box.angle - around.space.angle) === 0;
  const start = rectIn(around.space, box);
  const pulled = turned(by, -box.angle);
  const axes = (["x", "y"] as const).filter((axis) => handle[axis] !== 0 && box[LENGTH[axis]] > 0);
  /** The side that stays, and how long the box gets when the held one stops at a guide. */
  const stopped = (axis: Axis, length: number) => {
    const still = handle[axis] === 1 ? start[axis] : start[axis] + start[LENGTH[axis]];
    const edge = edgeAtGuide(around, still + handle[axis] * length, axis, snap.reach);
    const to = edge === null ? null : (edge - still) * handle[axis];
    return to !== null && to >= 1 ? { length: to, off: Math.abs(to - length) } : null;
  };
  const guides = (place: DesignPlace) => {
    const side = (axis: Axis) => (handle[axis] === 0 ? [] : [handle[axis] === 1 ? 2 : 0]);
    return hasGuides
      ? guidesOf(around, rectIn(around.space, place), { x: side("x"), y: side("y") })
      : null;
  };
  const lengthOf = (axis: Axis) => box[LENGTH[axis]] + handle[axis] * pulled[axis];

  if (!isToScale && !keepsShape) {
    const exact = { x: false, y: false };
    const local = { ...pulled };
    for (const axis of hasGuides ? axes : []) {
      const stop = stopped(axis, lengthOf(axis));
      if (stop === null) continue;
      local[axis] = handle[axis] * (stop.length - box[LENGTH[axis]]);
      exact[axis] = true;
    }
    const operations = beside(
      tree,
      nodes,
      resize(tree, idOf(first), handle, turned(local, box.angle), false, exact),
    );
    return { operations, guides: guides(placeAfter(tree, first, operations)) };
  }

  /** How many times larger, by the side that is pulled the furthest. */
  const [main] = axes.toSorted(
    (one, other) => lengthOf(other) / box[LENGTH[other]] - lengthOf(one) / box[LENGTH[one]],
  );
  if (main === undefined) return { operations: [], guides: null };
  const smallest = 1 / Math.max(box.width, box.height);
  const wanted = Math.max(smallest, Math.round(lengthOf(main)) / box[LENGTH[main]]);
  const stops = (hasGuides ? axes : []).flatMap((axis) => {
    const stop = stopped(axis, box[LENGTH[axis]] * wanted);
    return stop === null ? [] : [{ scale: stop.length / box[LENGTH[axis]], off: stop.off }];
  });
  const [stop] = stops.toSorted((one, other) => one.off - other.off);
  const scale = stop?.scale ?? wanted;
  if (isToScale) {
    const still = pointOf(box, { x: -handle.x, y: -handle.y });
    return {
      operations: scaleAll(tree, nodes, still, scale),
      guides: guides(scaledFrom(box, still, scale)),
    };
  }
  const further = {
    x: handle.x * (scale - 1) * box.width,
    y: handle.y * (scale - 1) * box.height,
  };
  const isStopped = stop !== undefined;
  const operations = beside(
    tree,
    nodes,
    resize(tree, idOf(first), handle, isStopped ? turned(further, box.angle) : by, true, {
      x: isStopped,
      y: isStopped,
    }),
  );
  return { operations, guides: guides(placeAfter(tree, first, operations)) };
}
const placeAfter = (tree: DesignTree, node: DesignNode, operations: Operations) => {
  const after = treeAfter(tree, operations);
  return placeOf(after, after.nodes.get(idOf(node)) ?? node);
};

type Json = DesignProps[string];
const isSettings = (value: Json | undefined): value is DesignProps =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** Those of `settings` that are lengths, `scale` times as long. Entries of a map one by one. */
const scaledSettings = (settings: DesignProps, lengths: ReadonlyArray<string>, scale: number) =>
  Object.fromEntries(
    Object.entries(settings).flatMap(([key, value]) =>
      lengths.includes(key) && typeof value === "number"
        ? [[key, rounded(value * scale, 3)] as const]
        : [],
    ),
  );
const scaledEntries = (value: Json | undefined, lengths: ReadonlyArray<string>, scale: number) =>
  isSettings(value)
    ? Object.fromEntries(
        Object.entries(value).flatMap(([id, entry]) => {
          const scaled = isSettings(entry) ? scaledSettings(entry, lengths, scale) : {};
          return Object.keys(scaled).length === 0 ? [] : [[id, scaled] as const];
        }),
      )
    : {};

const BOX = ["x", "y", "width", "height"];
/** The size of a text that does not say it. */
const FONT_SIZE = 16;
/** All that has a length in an element, its place left out: strokes, corners, effects, letters. */
function looksToScale({ type, props }: DesignNode["element"], scale: number): DesignProps {
  const { corners, strokes, effects, layout, runs, data } = props;
  const looks: Record<string, DesignProps> = {
    corners: isSettings(corners) ? scaledSettings(corners, Object.keys(corners), scale) : {},
    strokes: scaledEntries(strokes, ["width"], scale),
    effects: scaledEntries(effects, ["x", "y", "blur", "spread", "radius"], scale),
    runs: scaledEntries(runs, ["fontSize"], scale),
    layout: isSettings(layout)
      ? {
          ...scaledSettings(layout, ["gap", "crossGap"], scale),
          ...(isSettings(layout.padding) && {
            padding: scaledSettings(layout.padding, Object.keys(layout.padding), scale),
          }),
        }
      : {},
  };
  const { fontSize } = props;
  return {
    ...Object.fromEntries(
      Object.entries(looks).filter(([, settings]) => Object.keys(settings).length > 0),
    ),
    ...(type === "text" && {
      fontSize: rounded((typeof fontSize === "number" ? fontSize : FONT_SIZE) * scale, 3),
    }),
    ...(type === "path" && typeof data === "string" && { data: scaledPath(data, scale, scale) }),
  };
}

/** Elements and all they hold drawn `scale` times as large, from a point that stays. */
function scaleAll(tree: DesignTree, nodes: Nodes, still: DesignPoint, scale: number): Operations {
  if (scale === 1) return [];
  const inside = (node: DesignNode): Operations =>
    node.children.flatMap((child) => [
      updateOf(child.element, {
        ...scaledSettings(child.element.props, BOX, scale),
        ...looksToScale(child.element, scale),
      }),
      ...inside(child),
    ]);
  const placed = nodes.map((node) => ({
    id: idOf(node),
    place: scaledFrom(placeOf(tree, node), still, scale),
    holder: holderOf(tree, node),
    more: looksToScale(node.element, scale),
  }));
  return beside(tree, nodes, [...placeAll(tree, placed), ...nodes.flatMap(inside)]);
}

/** Elements turned together around a point of the page. */
export function turnAll(
  tree: DesignTree,
  ids: Ids,
  center: DesignPoint,
  degrees: number,
): Operations {
  const nodes = movable(tree, ids);
  const placed = placeAll(
    tree,
    nodes.map((node) => {
      const { element, box } = node;
      // Without a size of its own, a turned group moves each time something in it does.
      const isLoose = isDesignGroup(element.type) && element.props.width === undefined;
      return {
        id: element.id,
        place: turnedAround(placeOf(tree, node), center, degrees),
        holder: holderOf(tree, node),
        ...(isLoose &&
          degrees !== 0 && {
            more: { width: rounded(box.width, 3), height: rounded(box.height, 3) },
          }),
      };
    }),
  );
  return beside(tree, nodes, placed);
}
/** Elements turned by a hand that went from one point to another around the middle of them all. */
export function turnByHand(
  tree: DesignTree,
  ids: Ids,
  { from, to, straight }: { from: DesignPoint; to: DesignPoint; straight: boolean },
): Operations {
  const place = placeAround(tree, movable(tree, ids));
  if (place === null) return [];
  const degrees = turnedPlace(place, place.middle, from, to, straight).angle - place.angle;
  return turnAll(tree, ids, place.middle, degrees);
}

/** Moves each element by its own step, in a space they share. */
const moveEach = (
  tree: DesignTree,
  space: DesignSpace,
  steps: ReadonlyArray<{ readonly node: DesignNode; readonly step: DesignPoint }>,
): Operations =>
  beside(
    tree,
    steps.map(({ node }) => node),
    placeAll(
      tree,
      steps.map(({ node, step }): DesignPlaced => ({
        id: idOf(node),
        place: movedPlace(placeOf(tree, node), turned(step, space.angle)),
        holder: holderOf(tree, node),
      })),
    ),
  );

export type DesignEdge = "left" | "center" | "right" | "top" | "middle" | "bottom";
const EDGES: Readonly<Record<DesignEdge, { readonly axis: Axis; readonly share: number }>> = {
  left: { axis: "x", share: 0 },
  center: { axis: "x", share: 0.5 },
  right: { axis: "x", share: 1 },
  top: { axis: "y", share: 0 },
  middle: { axis: "y", share: 0.5 },
  bottom: { axis: "y", share: 1 },
};

/** What elements are lined up in: the box around them, or for only one the frame it is in. */
function alignedIn(tree: DesignTree, nodes: Nodes, rects: ReadonlyArray<DesignRect>) {
  if (nodes.some(({ element }) => layoutAround(tree, element) !== null)) return null;
  if (nodes.length > 1) return boundsOf(rects);
  const holder = nodes[0] === undefined ? undefined : tree.nodes.get(holderOf(tree, nodes[0]));
  return holder?.element.type === "frame"
    ? { x: 0, y: 0, width: holder.box.width, height: holder.box.height }
    : null;
}
/** Whether a frame decides where one of them is: they have no place to choose. */
export const isLaidOut = (tree: DesignTree, ids: Ids) =>
  outermost(tree, ids).some(({ element }) => layoutAround(tree, element) !== null);
export const canAlign = (tree: DesignTree, ids: Ids) => {
  const nodes = placeable(tree, ids);
  return alignedIn(tree, nodes, rectsIn(tree, PAGE_SPACE, nodes)) !== null;
};

/** Lines elements up on one side of the box around them, or on their middles. */
export function align(tree: DesignTree, ids: Ids, edge: DesignEdge): Operations {
  const nodes = placeable(tree, ids);
  const space = sharedSpace(tree, nodes);
  const rects = rectsIn(tree, space, nodes);
  const box = alignedIn(tree, nodes, rects);
  if (box === null) return [];
  const { axis, share } = EDGES[edge];
  const length = LENGTH[axis];
  const steps = nodes.map((node, index) => {
    const rect = rects[index]!;
    const step = box[axis] + share * box[length] - rect[axis] - share * rect[length];
    return { node, step: { x: 0, y: 0, [axis]: step } };
  });
  return moveEach(tree, space, steps);
}

/** Elements along an axis, in the order of their middles, and the room between each two. */
function inRow(tree: DesignTree, ids: Ids, axis: Axis) {
  const nodes = placeable(tree, ids);
  const space = sharedSpace(tree, nodes);
  const length = LENGTH[axis];
  const row = rectsIn(tree, space, nodes)
    .map((rect, index) => ({ node: nodes[index]!, start: rect[axis], length: rect[length] }))
    .sort((one, other) => one.start + one.length / 2 - other.start - other.length / 2);
  const gaps = row.slice(1).map((each, index) => {
    const before = row[index]!;
    return each.start - before.start - before.length;
  });
  return { space, row, gaps };
}

/** The room between elements along an axis: null when it is not the same everywhere. */
export function gapBetween(tree: DesignTree, ids: Ids, axis: Axis): number | null {
  const [first, ...others] = inRow(tree, ids, axis).gaps;
  return first !== undefined && others.every((gap) => Math.abs(gap - first) < 0.01)
    ? rounded(first, 2)
    : null;
}
/** The axis elements are laid out along: the one that has the most room between them. */
export function rowAxis(tree: DesignTree, ids: Ids): Axis {
  const room = (axis: Axis) => inRow(tree, ids, axis).gaps.reduce((sum, gap) => sum + gap, 0);
  return room("y") > room("x") ? "y" : "x";
}

/**
 * Puts the same room between elements along an axis: `gap`, from the first one on, or without one
 * what there is between the first and the last, shared out.
 */
export function spread(tree: DesignTree, ids: Ids, axis: Axis, gap?: number): Operations {
  const { space, row, gaps } = inRow(tree, ids, axis);
  if (gaps.length === 0) return [];
  const start = Math.min(...row.map((each) => each.start));
  const end = Math.max(...row.map((each) => each.start + each.length));
  const taken = row.reduce((sum, { length }) => sum + length, 0);
  const room = gap ?? (end - start - taken) / gaps.length;
  let at = start;
  const steps = row.map(({ node, start: was, length }) => {
    const step = at - was;
    at += length + room;
    return { node, step: { x: 0, y: 0, [axis]: step } };
  });
  return moveEach(tree, space, steps);
}

/** Puts one side of the box around elements at a place in what holds them all. */
export function moveCornerTo(tree: DesignTree, ids: Ids, axis: Axis, value: number): Operations {
  const nodes = movable(tree, ids);
  const space = sharedSpace(tree, nodes);
  const corner = cornerAround(tree, nodes);
  if (corner === null) return [];
  const step = { x: 0, y: 0, [axis]: value - corner[axis] };
  return moveEach(
    tree,
    space,
    nodes.map((node) => ({ node, step })),
  );
}
/** The top left corner of the box around elements, in what holds them all. */
export function cornerAround(tree: DesignTree, nodes: Nodes): DesignPoint | null {
  const [first, ...others] = nodes;
  if (first === undefined) return null;
  if (others.length === 0) return cornerIn(first.outline);
  const { x, y } = boundsOf(rectsIn(tree, sharedSpace(tree, nodes), nodes))!;
  return { x: rounded(x, 3), y: rounded(y, 3) };
}
/** Gives the box around elements a length, and what they hold the size that goes with it. */
export function scaleTo(tree: DesignTree, ids: Ids, axis: Axis, length: number): Operations {
  const nodes = movable(tree, ids);
  const box = placeAround(tree, nodes);
  if (box === null || box[LENGTH[axis]] === 0 || holdsLocked(nodes)) return [];
  return scaleAll(tree, nodes, pointOf(box, { x: -1, y: -1 }), length / box[LENGTH[axis]]);
}

/** Puts elements in front of all their siblings, or behind them, in the order they have. */
export function stack(tree: DesignTree, ids: Ids, to: "front" | "back"): Operations {
  const nodes = movable(tree, ids);
  const moving = nodes.filter((node) => {
    const holder = holderOf(tree, node);
    const siblings = heldBy(tree, holder);
    const count = nodes.filter((each) => holderOf(tree, each) === holder).length;
    const there = to === "front" ? siblings.slice(-count) : siblings.slice(0, count);
    return !there.every(({ id }) => nodes.some((each) => idOf(each) === id));
  });
  return placeAll(
    tree,
    moving.map((node) => ({
      id: idOf(node),
      place: placeOf(tree, node),
      holder: holderOf(tree, node),
    })),
    to === "front" ? Number.POSITIVE_INFINITY : 0,
  );
}

/** Whether all of them have it, so the next press takes it away. */
export const isAll = (tree: DesignTree, ids: Ids, setting: "locked" | "hidden") => {
  const nodes = outermost(tree, ids);
  return nodes.length > 0 && nodes.every(({ element }) => element.props[setting] === true);
};
/** Locks or hides elements, or takes it back when all of them are. */
export function toggleAll(tree: DesignTree, ids: Ids, setting: "locked" | "hidden"): Operations {
  const isOn = isAll(tree, ids, setting);
  return outermost(tree, ids)
    .filter(({ element }) => (element.props[setting] === true) === isOn)
    .map(({ element }) => updateOf(element, { [setting]: isOn ? null : true }));
}

const typeIn = (tree: DesignTree, holder: string) => tree.nodes.get(holder)?.element.type ?? "page";
/** Whether they can go into a new group or a new frame, where they are. */
export const canHoldTogether = (tree: DesignTree, ids: Ids): boolean =>
  canHoldDesign(typeIn(tree, holderOfAll(tree, movable(tree, ids))), "group");

/** The closest element that holds them all. */
const holderOfAll = (tree: DesignTree, nodes: Nodes): string => {
  let holder = nodes[0] === undefined ? tree.page : holderOf(tree, nodes[0]);
  while (holder !== tree.page && !nodes.every((node) => isInside(tree, idOf(node), holder))) {
    holder = tree.nodes.get(holder)?.element.parentId ?? tree.page;
  }
  return holder;
};

/**
 * Puts elements into a new group or a new frame, which takes the place of the one in front. All of
 * it stays where it is seen.
 */
export function holdTogether(
  tree: DesignTree,
  ids: Ids,
  made: {
    readonly id: string;
    readonly type: "group" | "frame" | "combination" | "mask";
    readonly props: DesignProps;
  },
  seenRevision: number,
): Operations {
  const nodes = movable(tree, ids);
  const front = nodes.at(-1);
  if (front === undefined) return [];
  const holder = holderOfAll(tree, nodes);
  if (!canHoldDesign(typeIn(tree, holder), made.type)) return [];
  const space = spaceOf(tree, holder);
  const { x, y, width, height } = boundsOf(rectsIn(tree, space, nodes))!;
  // A frame is on whole units, and cuts nothing of what it takes.
  const [left, top] = made.type === "frame" ? [Math.floor(x), Math.floor(y)] : [x, y];
  const rect =
    made.type === "frame"
      ? { x: left, y: top, width: Math.ceil(x + width) - left, height: Math.ceil(y + height) - top }
      : {
          x: rounded(x, 3),
          y: rounded(y, 3),
          width: rounded(width, 3),
          height: rounded(height, 3),
        };
  const index = heldBy(tree, holder).findIndex(({ id }) => isInside(tree, idOf(front), id)) + 1;
  const create = createAll(tree, holder, [{ ...made, props: { ...made.props, ...rect } }], index);
  const after = treeAfter(tree, create);
  // A frame that lays out what it holds puts the new one elsewhere than around them.
  const [around, inside] = [spaceInside(space, { ...rect, rotation: 0 }), spaceOf(after, made.id)];
  const put = placeAll(
    after,
    nodes.map((node) => {
      const place = placeOf(tree, node);
      return {
        id: idOf(node),
        place:
          layoutAround(tree, node.element) === null
            ? place
            : { ...place, middle: ontoPage(inside, intoSpace(around, place.middle)) },
        holder: made.id,
      };
    }),
  );
  const lines = followedInto(tree, treeAfter(after, put), nodes.map(idOf));
  const whole = asOneBatch(tree, [...create, ...put, ...lines]);
  const all = withoutEmptied(tree, whole, seenRevision);
  return beside(tree, nodes, all, [holder]);
}

export const groupsIn = (tree: DesignTree, ids: Ids): Nodes =>
  movable(tree, ids).filter(
    ({ element, children }) => isDesignGroup(element.type) && children.length > 0,
  );

/** Takes groups away and leaves what they held where it is seen, at their place. */
export function ungroup(tree: DesignTree, ids: Ids, seenRevision: number): Operations {
  const operations: Array<DesignOperation> = [];
  let now = tree;
  for (const { element } of groupsIn(tree, ids)) {
    const group = now.nodes.get(element.id)!;
    const holder = holderOf(now, group);
    const index = heldBy(now, holder).findIndex(({ id }) => id === element.id);
    const out = placeAll(
      now,
      group.children.map((child) => ({ id: idOf(child), place: placeOf(now, child), holder })),
      index,
    );
    const left = leftWhere(now, (id) => id === element.id);
    operations.push(...left, ...out, deleteOf(element, seenRevision));
    now = treeAfter(tree, operations);
  }
  return beside(tree, groupsIn(tree, ids), asOneBatch(tree, operations));
}

/** Deletes elements, with the groups that would be left with nothing. */
export function deleteAll(tree: DesignTree, ids: Ids, seenRevision: number): Operations {
  const gone = movable(tree, ids).map(({ element }) => deleteOf(element, seenRevision));
  const all = withoutEmptied(tree, gone, seenRevision).map(({ id }) => id);
  const nodes = outermost(tree, all);
  // Copies first: a component that goes with all its copies is not kept for them.
  const inTurn = nodes.toSorted(
    (one, other) => Number(isDesignCopy(other.element)) - Number(isDesignCopy(one.element)),
  );
  const deleted = inTurn.map(({ element }) => deleteOf(element, seenRevision));
  const isGone = (id: string) => nodes.some((node) => isInside(tree, id, idOf(node)));
  // With room for what a caller adds, as when one track is kept.
  const others = beside(tree, nodes, deleted).length + 20;
  return beside(tree, nodes, [...leftWhere(tree, isGone, others), ...deleted]);
}

/** What is beside the chosen elements, to choose all of it: they are among it. */
export function allBeside(tree: DesignTree, ids: Ids): Ids {
  const nodes = outermost(tree, ids);
  const beside = heldBy(tree, nodes.length === 0 ? tree.page : holderOfAll(tree, nodes));
  return beside
    .filter(({ props }) => props.hidden !== true && props.locked !== true)
    .map(({ id }) => id);
}
