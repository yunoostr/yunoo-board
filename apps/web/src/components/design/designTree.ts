/** The elements of a page as the canvas draws, finds and places them. */
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { isInDesignFlow, isRoutedLine, lineTarget, routeLine } from "@yunoo/shared/designArrows";
import { isDesignCopy, readCopyPart } from "@yunoo/shared/designCopies";
import { resolveDesign } from "@yunoo/shared/designLibrary";
import {
  autoLayoutOf,
  type DesignLayoutRect,
  isLaidOutWithin,
  layOutDesign,
} from "@yunoo/shared/designLayout";
import { combineTime } from "@yunoo/shared/designCombine";
import { isDesignGroup } from "@yunoo/shared/designElement";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";
import { type DesignPath, designPathBounds } from "@yunoo/shared/designPath";
import { shapeCorners } from "@yunoo/shared/designShapes";

import { type CombinedNode, combinedNode, nodeAt } from "./combine/combinedNode";
import {
  boxAt,
  type DesignBox,
  type DesignPlace,
  type DesignSpace,
  isInPolygon,
  lineEnds,
  linePlace,
  middleOf,
  minus,
  PAGE_SPACE,
  placeIn,
  plus,
  spaceInside,
  turned,
  uprightAround,
} from "./designGeometry";
import { inkAround, shapePaints, strokesOf } from "./designPaint";
import { type DesignMask, isInMask, maskOf, shownIn } from "./mask/maskNode";
import { textRoom, textSize } from "./designText";
import {
  boundsOf,
  contains,
  type DesignPoint,
  type DesignRect,
  type DesignSize,
  grown,
  rectOf,
  touches,
} from "./designView";
import { isInPath, nearestOnPath, pathShape } from "./pen/pathShape";

export interface DesignNode {
  readonly element: DesignElement;
  /**
   * In the element that holds it. A text that grows has the size it takes here, and what a frame
   * lays out the place and the size it gives.
   */
  readonly box: DesignBox;
  /**
   * Its edges as they are seen: a group's go around what it holds now, wherever its own box is. That
   * box says only what the group turns around.
   */
  readonly outline: DesignBox;
  /** From back to front. */
  readonly children: ReadonlyArray<DesignNode>;
  /** What it covers in the element that holds it, with what goes past its own edges. */
  readonly extent: DesignRect;
  /** What is painted there: `extent` with strokes, shadows and blurs, which take no room. */
  readonly ink: DesignRect;
  /** Of a curved line, in its own space: from one end of its box to the other. */
  readonly curve?: DesignPath;
  /** A frame that hides what goes past its edges. One that has nothing to hide does not say so. */
  readonly clips: boolean;
  /** What a combination draws in its place: one path, or a group when its shapes are not combined. */
  readonly combined?: CombinedNode;
  /** What cuts all the rest of what a mask holds. */
  readonly mask?: DesignMask;
}

export interface DesignTree {
  readonly page: string;
  readonly fonts: number;
  /** What the page itself holds, from back to front. */
  readonly top: ReadonlyArray<DesignNode>;
  readonly nodes: ReadonlyMap<string, DesignNode>;
  /** Some combinations were left for another go, which has the others already. */
  readonly isPending: boolean;
}

const numberOr = (value: DesignProps[string] | undefined, other: number) =>
  typeof value === "number" ? value : other;

export const cornersOf = ({ type, props }: DesignElement, size: DesignSize) =>
  shapeCorners(type, props, size);

/** What says how large a group is: not the lines that go to it, or from one thing in it to another. */
const holding = (children: ReadonlyArray<DesignNode>) => {
  const others = children.filter(({ element }) => !isRoutedLine(element));
  return others.length === 0 ? children : others;
};

const boxOf = (element: DesignElement, children: ReadonlyArray<DesignNode>): DesignBox => {
  const { type, props } = element;
  const rect = rectOf(element);
  const rotation = numberOr(props.rotation, 0);
  if (type === "text") return { ...rect, ...textSize(element), rotation };
  if (type === "line") return { ...rect, height: 0, rotation };
  if (type === "path") {
    const { bounds } = pathShape(element);
    return {
      ...rect,
      width: numberOr(props.width, bounds === null ? 0 : Math.max(0, bounds.x + bounds.width)),
      height: numberOr(props.height, bounds === null ? 0 : Math.max(0, bounds.y + bounds.height)),
      rotation,
    };
  }
  if (isDesignGroup(type)) {
    const held = boundsOf(holding(children).map(({ extent }) => extent));
    return {
      ...rect,
      width: numberOr(props.width, held === null ? 0 : Math.max(0, held.x + held.width)),
      height: numberOr(props.height, held === null ? 0 : Math.max(0, held.y + held.height)),
      rotation,
    };
  }
  return { ...rect, rotation };
};

/** `rect` of the inside of `box`, as a box beside it. */
const outside = (box: DesignBox, rect: DesignRect): DesignBox => {
  const half = { x: box.width / 2, y: box.height / 2 };
  const middle = plus(middleOf(box), turned(minus(middleOf(rect), half), box.rotation));
  const { width, height } = rect;
  return {
    x: middle.x - width / 2,
    y: middle.y - height / 2,
    width,
    height,
    rotation: box.rotation,
  };
};

const outlineOf = (
  { type }: DesignElement,
  box: DesignBox,
  children: ReadonlyArray<DesignNode>,
  mask: DesignMask | undefined,
): DesignBox => {
  if (mask !== undefined) return outside(box, mask.bounds);
  if (!isDesignGroup(type) || children.length === 0) return box;
  const edges = holding(children).map(({ outline }) => uprightAround(asPlace(outline)));
  return outside(box, boundsOf(edges)!);
};
const asPlace = (box: DesignBox) => placeIn(PAGE_SPACE, box);

function makeNode(
  element: DesignElement,
  children: ReadonlyArray<DesignNode>,
  given: DesignRect | undefined,
  route: LineRoute | undefined,
  isOver: () => boolean,
): DesignNode {
  if (element.type === "combination") {
    return combinedNode(
      element,
      children,
      (drawn, held) => makeNode(drawn, held, undefined, undefined, isOver),
      outside,
      isOver,
    );
  }
  const box =
    route !== undefined
      ? route.box
      : given === undefined
        ? boxOf(element, children)
        : { ...given, rotation: numberOr(element.props.rotation, 0) };
  const inside = { x: 0, y: 0, width: box.width, height: box.height };
  // The curves of a path may leave the box that a file gives it.
  const curves =
    element.type === "path"
      ? pathShape(element).bounds
      : route?.curve === undefined
        ? null
        : designPathBounds(route.curve);
  const held = curves ?? boundsOf(children.map(({ extent }) => extent));
  const painted = curves ?? boundsOf(children.map(({ ink }) => ink));
  const isFrame = element.type === "frame";
  const clips =
    isFrame && element.props.overflow !== true && painted !== null && !contains(inside, painted);
  const mask = element.type === "mask" ? maskOf(children) : undefined;
  const withInside = (rect: DesignRect | null) => {
    if (mask !== undefined) return mask.bounds;
    if (rect === null || clips) return inside;
    // A group's own box says only what it turns around.
    return isDesignGroup(element.type) ? rect : boundsOf([inside, rect])!;
  };
  /** In the element that holds this one. */
  const upright = (covered: DesignRect) => uprightAround(asPlace(outside(box, covered)));
  return {
    element,
    box,
    outline: outlineOf(element, box, children, mask),
    children,
    extent: upright(withInside(held)),
    ink: upright(inkAround(element.type, element.props, withInside(painted))),
    ...(route?.curve !== undefined && { curve: route.curve }),
    clips,
    ...(mask !== undefined && { mask }),
  };
}

/** What keeps its own size and is put with all of it in the room it takes: a group, what is turned. */
const isPutWhole = ({ type, props }: DesignElement) =>
  isDesignGroup(type) || numberOr(props.rotation, 0) !== 0;

/** The node of an element that its frame puts elsewhere than its settings say. */
function putAt(node: DesignNode, to: DesignPoint): DesignNode {
  const { x, y } = uprightAround(asPlace(node.outline));
  const by = { x: to.x - x, y: to.y - y };
  if (by.x === 0 && by.y === 0) return node;
  const before = known.put.get(node);
  if (before !== undefined && before.by.x === by.x && before.by.y === by.y) return before.node;
  const moved = <Rect extends DesignRect>(rect: Rect): Rect => ({ ...rect, ...plus(rect, by) });
  const { box, outline, extent, ink } = node;
  const put = {
    ...nodeAt(node, moved(box)),
    outline: moved(outline),
    extent: moved(extent),
    ink: moved(ink),
  };
  known.put.set(node, { by, node: put });
  return put;
}

/** Where a line that hangs on others goes, in what holds it. */
interface LineRoute {
  readonly box: DesignBox;
  readonly curve?: DesignPath;
}

/** What each end of a line hangs on, null for one that is free. */
export function lineHolds(tree: DesignTree, line: DesignElement) {
  const holds = (end: "from" | "to") => {
    const target = lineTarget((id) => tree.nodes.get(id)?.element, line, end);
    return (target && tree.nodes.get(target.id)) ?? null;
  };
  return { from: holds("from"), to: holds("to") };
}

/** From the places that a tree gives to what the line hangs on. */
function routeOf(tree: DesignTree, line: DesignElement): LineRoute {
  const { props, parentId } = line;
  const space = spaceOf(tree, parentId);
  const saved = lineEnds(placeIn(space, boxOf(line, [])));
  const { from, to } = lineHolds(tree, line);
  const endOf = (node: DesignNode | null, free: DesignPoint) =>
    node === null
      ? free
      : { ...outlinePlace(tree, node), isRound: node.element.type === "ellipse" };
  const { start, startHandle, endHandle, end } = routeLine(
    endOf(from, saved.start),
    endOf(to, saved.end),
    props.curved === true,
    { start: props.start === "arrow", end: props.end === "arrow" },
  );
  const place = linePlace(start, end);
  const box = boxAt(space, place);
  if (startHandle === start && endHandle === end) return { box };
  const into = (point: DesignPoint) => turned(minus(point, start), -place.angle);
  return {
    box,
    curve: [
      {
        points: [
          { x: 0, y: 0, in: null, out: into(startHandle) },
          { x: box.width, y: 0, in: into(endHandle), out: null },
        ],
        closed: false,
      },
    ],
  };
}
const isSameRoute = (one: LineRoute | undefined, other: LineRoute) =>
  JSON.stringify(one) === JSON.stringify(other);

interface KnownNodes {
  readonly fonts: number;
  /** The node an element had last: kept while nothing in it changed, so only what did is drawn. */
  readonly nodes: WeakMap<
    DesignElement,
    {
      readonly node: DesignNode;
      readonly given: DesignRect | undefined;
      readonly route: LineRoute | undefined;
    }
  >;
  /** Where each line that hangs on others went last. */
  readonly routes: WeakMap<DesignElement, LineRoute>;
  readonly put: WeakMap<DesignNode, { readonly by: DesignPoint; readonly node: DesignNode }>;
}
const nothingKnown = (fonts: number): KnownNodes => ({
  fonts,
  nodes: new WeakMap(),
  routes: new WeakMap(),
  put: new WeakMap(),
});
let known = nothingKnown(0);
/** In milliseconds, what combining shapes may take of one go: the page answers in between. */
export const COMBINE_SLICE = 80;

const isSameRect = (one: DesignRect | undefined, other: DesignRect | undefined) =>
  one === other ||
  (one !== undefined &&
    other !== undefined &&
    one.x === other.x &&
    one.y === other.y &&
    one.width === other.width &&
    one.height === other.height);

/**
 * What follows a saved color or text style has its values here. `fonts` goes up when a font comes in:
 * texts are then measured again. Past what `isOver` says, shapes are left for another go to combine.
 */
export function designTree(
  elements: DesignElements,
  page: string,
  fonts: number,
  isOver: () => boolean = combineTime(COMBINE_SLICE),
): DesignTree {
  if (known.fonts !== fonts) known = nothingKnown(fonts);
  const held = new Map<string, Array<DesignElement>>();
  for (const element of resolveDesign(elements).values()) {
    if (element.parentId === null) continue;
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element]);
    else siblings.push(element);
  }
  for (const siblings of held.values()) siblings.sort(compareDesignSiblings);
  const childrenOf = (id: string) => held.get(id) ?? [];
  let tree = placedTree(childrenOf, page, fonts, isOver);
  // Lines go where the last tree had them, until the places of this one say otherwise. More than one
  // round is for a line that goes to a group of nothing but lines.
  const lines = [...tree.nodes.values()].flatMap(({ element }) =>
    isRoutedLine(element) ? [element] : [],
  );
  for (let left = 3; lines.length > 0 && left > 0; left--) {
    const moved = lines.filter((line) => {
      const route = routeOf(tree, line);
      if (isSameRoute(known.routes.get(line), route)) return false;
      known.routes.set(line, route);
      return true;
    });
    if (moved.length === 0) break;
    tree = placedTree(childrenOf, page, fonts, isOver);
  }
  return tree;
}

function placedTree(
  childrenOf: (id: string) => ReadonlyArray<DesignElement>,
  page: string,
  fonts: number,
  isOver: () => boolean,
): DesignTree {
  const nodes = new Map<string, DesignNode>();
  /** Those a frame puts whole, before it does. */
  const whole = new Map<string, DesignNode>();
  const wholeNode = (element: DesignElement): DesignNode => {
    const node = whole.get(element.id) ?? ownNode(element, undefined);
    whole.set(element.id, node);
    return node;
  };
  const roomOf = (element: DesignElement) => {
    if (isPutWhole(element)) return uprightAround(asPlace(wholeNode(element).outline));
    // A path without a size has that of its curves, and a line no height.
    return element.type === "path" || element.type === "line"
      ? boxOf(element, [])
      : rectOf(element);
  };

  const measure = (element: DesignElement, width: number | null) => textRoom(element, width, fonts);

  /** `places` are those of the frame that lays it out, when one does. */
  const nodeOf = (
    element: DesignElement,
    places: ReadonlyMap<string, DesignLayoutRect> | undefined,
  ): DesignNode => {
    const place = places?.get(element.id);
    const node =
      place !== undefined && isPutWhole(element)
        ? putAt(wholeNode(element), place)
        : ownNode(element, place === undefined ? undefined : places);
    nodes.set(element.id, node);
    return node;
  };
  const ownNode = (
    element: DesignElement,
    laidOut: ReadonlyMap<string, DesignLayoutRect> | undefined,
  ): DesignNode => {
    const isAuto = autoLayoutOf(element) !== null;
    const places =
      isAuto && (laidOut === undefined || !isLaidOutWithin(element))
        ? layOutDesign(element, { childrenOf, roomOf, measure })
        : isAuto
          ? laidOut
          : undefined;
    const children = childrenOf(element.id).map((child) => nodeOf(child, places));
    let given: DesignRect | undefined = laidOut?.get(element.id);
    if (given === undefined && places !== undefined) {
      const { x, y } = rectOf(element);
      given = { ...places.get(element.id)!, x, y };
    }
    const route = isRoutedLine(element) ? known.routes.get(element) : undefined;
    const before = known.nodes.get(element);
    if (
      before !== undefined &&
      before.route === route &&
      isSameRect(before.given, given) &&
      before.node.children.length === children.length &&
      before.node.children.every((child, index) => child === children[index])
    ) {
      return before.node;
    }
    const node = makeNode(element, children, given, route, isOver);
    if (node.combined?.result.isPending === true) isPending = true;
    else known.nodes.set(element, { node, given, route });
    return node;
  };
  let isPending = false;
  const top = childrenOf(page).map((element) => nodeOf(element, undefined));
  return { page, fonts, top, nodes, isPending };
}

/** The layout of what holds an element, when that decides where it is. */
export function layoutAround(tree: DesignTree, element: DesignElement) {
  return isInDesignFlow(element)
    ? autoLayoutOf(tree.nodes.get(element.parentId ?? "")?.element)
    : null;
}

/** The space inside an element, or the page's own. */
export function spaceOf(tree: DesignTree, id: string | null): DesignSpace {
  const node = id === null ? undefined : tree.nodes.get(id);
  return node === undefined
    ? PAGE_SPACE
    : spaceInside(spaceOf(tree, node.element.parentId), node.box);
}

export const placeOf = (tree: DesignTree, { element, box }: DesignNode): DesignPlace =>
  placeIn(spaceOf(tree, element.parentId), box);
/** Where its edges are seen: those of a group go around what it holds. */
export const outlinePlace = (tree: DesignTree, { element, outline }: DesignNode): DesignPlace =>
  placeIn(spaceOf(tree, element.parentId), outline);

/** Whether `id` is `outer` or something it holds. */
export const isInside = (tree: DesignTree, id: string, outer: string): boolean => {
  for (let at: string | null = id; at !== null;) {
    if (at === outer) return true;
    at = tree.nodes.get(at)?.element.parentId ?? null;
  }
  return false;
};

/** Whether someone locked the element or what holds it: nothing of it is changed by hand. */
export const isLockedByHand = (tree: DesignTree, id: string): boolean => {
  const element = tree.nodes.get(id)?.element;
  return (
    element !== undefined &&
    (element.props.locked === true ||
      (element.parentId !== null && isLockedByHand(tree, element.parentId)))
  );
};

/** Whether a hand leaves it where it is: it is locked, or a part of a copy, whose component places it. */
export const isLocked = (tree: DesignTree, id: string): boolean =>
  readCopyPart(id) !== null || isLockedByHand(tree, id);

/** `point` from an element's holder into the element. */
const into = (box: DesignBox, point: DesignPoint) =>
  plus(turned(minus(point, middleOf(box)), -box.rotation), { x: box.width / 2, y: box.height / 2 });

/**
 * On the curve or its stroke, or in what is filled. Without a fill, an open one has no inside. Null
 * for one without a curve that can be read: its box then stands for it.
 */
const hitsPath = (element: DesignElement, box: DesignBox, at: DesignPoint, reach: number) => {
  const { path, bounds } = pathShape(element);
  const { fills, strokes, fillRule } = element.props;
  if (bounds === null) return null;
  // As small as an icon seen from afar: its holes are not to be aimed at either.
  const isTiny = Math.max(bounds.width, bounds.height) < 2 * reach;
  if (isTiny) return contains(grown(bounds, reach, reach), { ...at, width: 0, height: 0 });
  const widest = Math.max(0, ...strokesOf(strokes).map(({ width }) => width));
  if (nearestOnPath(path, at, Math.max(reach, widest / 2)) !== null) return true;
  const isFilled = shapePaints(fills, box).length > 0;
  const inside = isFilled ? path : path.filter(({ closed }) => closed);
  return isInPath(inside, fillRule === "evenodd" ? "evenodd" : "nonzero", at);
};

const hits = (node: DesignNode, point: DesignPoint, reach: number) => {
  const { element, box, curve } = node.combined?.node ?? node;
  const at = into(box, point);
  const { width, height } = box;
  if (curve !== undefined) return nearestOnPath(curve, at, reach) !== null;
  const inside = { x: 0, y: 0, width, height };
  const spot = { ...at, width: 0, height: 0 };
  const isOnPath = element.type === "path" ? hitsPath(element, box, at, reach) : null;
  if (isOnPath !== null) return isOnPath;
  // Too small or too thin to be aimed at.
  if (Math.min(width, height) < 2 * reach) return contains(grown(inside, reach, reach), spot);
  if (!contains(inside, spot)) return false;
  if (element.type === "ellipse") {
    return ((2 * at.x) / width - 1) ** 2 + ((2 * at.y) / height - 1) ** 2 <= 1;
  }
  return element.type === "polygon" || element.type === "star"
    ? isInPolygon(cornersOf(element, box), at)
    : true;
};

/**
 * What is under a point, from the page's own to the element on top. `reach`, in units of the page, is how
 * far from a thin element a click counts. The shapes of a combination are found where it shows, or
 * anywhere once it `isOpen`: chosen or entered. That of a mask is found once it `isChosen`. What `skips`
 * says is seen through.
 */
export function nodesAt(
  nodes: ReadonlyArray<DesignNode>,
  point: DesignPoint,
  reach: number,
  {
    isOpen = () => false,
    isChosen = () => false,
    skips = () => false,
  }: {
    readonly isOpen?: (id: string) => boolean;
    readonly isChosen?: (id: string) => boolean;
    readonly skips?: (node: DesignNode) => boolean;
  } = {},
): ReadonlyArray<DesignNode> {
  for (const node of nodes.toReversed()) {
    if (node.element.props.hidden === true || skips(node)) continue;
    const at = into(node.box, point);
    const { mask } = node;
    if (mask !== undefined && !isInMask(mask, at)) continue;
    const isHit = hits(node, point, reach);
    const drawn = node.combined?.node ?? node;
    const isGroup = isDesignGroup(drawn.element.type);
    // The shapes of a combination that could not be made are there, as those of a group are.
    const hasMore = node.combined === undefined || isGroup ? !node.clips : isOpen(node.element.id);
    if (isHit || hasMore) {
      const held =
        mask === undefined || isChosen(mask.shape) ? node.children : shownIn(node.children, mask);
      const deeper = nodesAt(held, at, reach, { isOpen, isChosen, skips });
      if (deeper.length > 0) return [node, ...deeper];
    }
    if (isHit && !isGroup) return [node];
  }
  return [];
}

/** The element a click picks: a group or a copy goes as one, unless something in it was picked already. */
export function pickedNode(
  tree: DesignTree,
  under: ReadonlyArray<DesignNode>,
  selected: ReadonlyArray<string>,
): DesignNode | null {
  const group = under.find(({ element }) => isDesignGroup(element.type));
  const isEntered = ({ element }: DesignNode) =>
    selected.some((id) => id !== element.id && isInside(tree, id, element.id));
  const whole = under.find(
    (node) => (node === group || isDesignCopy(node.element)) && !isEntered(node),
  );
  return whole ?? under.at(-1) ?? null;
}

/** Whether `area`, upright on the page, and a turned place have a point in common. */
const crosses = (area: DesignRect, place: DesignPlace) => {
  if (!touches(area, uprightAround(place))) return false;
  if (place.angle % 90 === 0) return true;
  const turnedArea = uprightAround({
    middle: turned(minus(middleOf(area), place.middle), -place.angle),
    angle: -place.angle,
    width: area.width,
    height: area.height,
  });
  const { width, height } = place;
  return touches(turnedArea, { x: -width / 2, y: -height / 2, width, height });
};

/**
 * What an area drawn on the page takes: all it touches that can be seen and moved. A frame on the
 * page that holds something is taken only whole. Otherwise the area was for what it holds.
 */
export function nodesTouching(tree: DesignTree, area: DesignRect): ReadonlyArray<DesignNode> {
  const isTaken = (node: DesignNode) => {
    const { hidden, locked } = node.element.props;
    return hidden !== true && locked !== true && crosses(area, outlinePlace(tree, node));
  };
  return tree.top.filter(isTaken).flatMap((node) => {
    const { element, children } = node;
    const isWhole = contains(area, uprightAround(outlinePlace(tree, node)));
    const isHolder = element.type === "frame" && !isDesignCopy(element);
    return !isHolder || children.length === 0 || isWhole ? [node] : children.filter(isTaken);
  });
}

/** How many hold an element, from the page down. */
const depthOf = (tree: DesignTree, { element }: DesignNode): number => {
  const holder = tree.nodes.get(element.parentId ?? "");
  return holder === undefined ? 0 : depthOf(tree, holder) + 1;
};

/**
 * The frame, or else the page, that takes what is put down at `point`, but none of `moving`. Among
 * what a frame lays out, one takes only what is smaller than itself: a card that is `held` goes before
 * or after another card, not into it. One further out than what is held can only be what holds such
 * elements, and takes it whatever its size, as a card does a picture as wide as itself.
 */
export function holderAt(
  tree: DesignTree,
  point: DesignPoint,
  moving: ReadonlyArray<string> = [],
  held?: DesignNode,
): string {
  const heldDepth = held === undefined ? 0 : depthOf(tree, held);
  const isPeer = ({ width, height }: DesignNode["box"], depth: number) =>
    held !== undefined &&
    depth >= heldDepth &&
    (held.box.width >= width || held.box.height >= height);
  const deepest = (
    nodes: ReadonlyArray<DesignNode>,
    at: DesignPoint,
    depth = 0,
    isLaidOut = false,
  ): string | null => {
    for (const { element, box, children } of nodes.toReversed()) {
      const { hidden, locked } = element.props;
      // A copy holds what its component does, and nothing more.
      if (element.type !== "frame" || isDesignCopy(element)) continue;
      if (moving.includes(element.id)) continue;
      if (hidden === true || locked === true) continue;
      if (isLaidOut && isPeer(box, depth)) continue;
      const inside = into(box, at);
      const spot = { ...inside, width: 0, height: 0 };
      if (contains({ x: 0, y: 0, width: box.width, height: box.height }, spot)) {
        return deepest(children, inside, depth + 1, autoLayoutOf(element) !== null) ?? element.id;
      }
    }
    return null;
  };
  return deepest(tree.top, point) ?? tree.page;
}
