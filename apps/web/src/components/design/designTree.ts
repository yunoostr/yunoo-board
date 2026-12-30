/** The elements of a page as the canvas draws, finds and places them. */
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { compareDesignSiblings } from "@yunoo/shared/designOrder";

import {
  type DesignBox,
  type DesignPlace,
  type DesignSpace,
  isInPolygon,
  middleOf,
  minus,
  PAGE_SPACE,
  placeIn,
  plus,
  polygonPoints,
  spaceInside,
  starPoints,
  turned,
  uprightAround,
} from "./designGeometry";
import { inkAround } from "./designPaint";
import { textSize } from "./designText";
import {
  boundsOf,
  contains,
  type DesignPoint,
  type DesignRect,
  type DesignSize,
  grown,
  rectOf,
} from "./designView";

export interface DesignNode {
  readonly element: DesignElement;
  /** In the element that holds it. A text that grows has the size it takes here. */
  readonly box: DesignBox;
  /** From back to front. */
  readonly children: ReadonlyArray<DesignNode>;
  /** What it covers in the element that holds it, with what goes past its own edges. */
  readonly extent: DesignRect;
  /** What is painted there: `extent` with strokes, shadows and blurs, which take no room. */
  readonly ink: DesignRect;
  /** A frame that hides what goes past its edges. One that has nothing to hide does not say so. */
  readonly clips: boolean;
}

export interface DesignTree {
  readonly page: string;
  readonly fonts: number;
  /** What the page itself holds, from back to front. */
  readonly top: ReadonlyArray<DesignNode>;
  readonly nodes: ReadonlyMap<string, DesignNode>;
}

const numberOr = (value: DesignProps[string] | undefined, other: number) =>
  typeof value === "number" ? value : other;

/** The settings of a polygon and of a star, for an element that does not say. */
export const cornersOf = ({ type, props }: DesignElement, size: DesignSize) =>
  type === "star"
    ? starPoints(numberOr(props.points, 5), numberOr(props.innerRadius, 0.4), size)
    : polygonPoints(numberOr(props.sides, 6), size);

const boxOf = (element: DesignElement, children: ReadonlyArray<DesignNode>): DesignBox => {
  const { type, props } = element;
  const rect = rectOf(element);
  const rotation = numberOr(props.rotation, 0);
  if (type === "text") return { ...rect, ...textSize(element), rotation };
  if (type === "line") return { ...rect, height: 0, rotation };
  if (type === "group") {
    const held = boundsOf(children.map(({ extent }) => extent));
    return {
      ...rect,
      width: numberOr(props.width, held === null ? 0 : Math.max(0, held.x + held.width)),
      height: numberOr(props.height, held === null ? 0 : Math.max(0, held.y + held.height)),
      rotation,
    };
  }
  return { ...rect, rotation };
};

function makeNode(element: DesignElement, children: ReadonlyArray<DesignNode>): DesignNode {
  const box = boxOf(element, children);
  const inside = { x: 0, y: 0, width: box.width, height: box.height };
  const held = boundsOf(children.map(({ extent }) => extent));
  const painted = boundsOf(children.map(({ ink }) => ink));
  const clips =
    painted !== null &&
    !contains(inside, painted) &&
    element.type === "frame" &&
    element.props.overflow !== true;
  /** In the element that holds this one. */
  const upright = (covered: DesignRect) =>
    uprightAround({
      middle: plus(middleOf(box), turned(minus(middleOf(covered), middleOf(inside)), box.rotation)),
      angle: box.rotation,
      width: covered.width,
      height: covered.height,
    });
  const withInside = (rect: DesignRect | null) =>
    rect === null || clips || contains(inside, rect) ? inside : boundsOf([inside, rect])!;
  const extent = upright(withInside(held));
  const ink = upright(inkAround(element.type, element.props, withInside(painted)));
  return { element, box, children, extent, ink, clips };
}

/** The node an element had last: kept while nothing in it changed, so only what did is drawn. */
let known = { fonts: 0, nodes: new WeakMap<DesignElement, DesignNode>() };

/** `fonts` goes up when a font comes in: texts are then measured again. */
export function designTree(elements: DesignElements, page: string, fonts: number): DesignTree {
  if (known.fonts !== fonts) known = { fonts, nodes: new WeakMap() };
  const held = new Map<string, Array<DesignElement>>();
  for (const element of elements.values()) {
    if (element.parentId === null) continue;
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element]);
    else siblings.push(element);
  }
  const nodes = new Map<string, DesignNode>();
  const nodesIn = (id: string): ReadonlyArray<DesignNode> =>
    (held.get(id) ?? []).sort(compareDesignSiblings).map((element) => {
      const children = nodesIn(element.id);
      const before = known.nodes.get(element);
      const isSame =
        before !== undefined &&
        before.children.length === children.length &&
        before.children.every((child, index) => child === children[index]);
      const node = isSame ? before : makeNode(element, children);
      if (!isSame) known.nodes.set(element, node);
      nodes.set(element.id, node);
      return node;
    });
  return { page, fonts, top: nodesIn(page), nodes };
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

/** Whether `id` is `outer` or something it holds. */
export const isInside = (tree: DesignTree, id: string, outer: string): boolean => {
  for (let at: string | null = id; at !== null;) {
    if (at === outer) return true;
    at = tree.nodes.get(at)?.element.parentId ?? null;
  }
  return false;
};

/** Whether the element or what holds it is locked: a hand does not move it. */
export const isLocked = (tree: DesignTree, id: string): boolean => {
  const element = tree.nodes.get(id)?.element;
  return (
    element !== undefined &&
    (element.props.locked === true ||
      (element.parentId !== null && isLocked(tree, element.parentId)))
  );
};

/** `point` from an element's holder into the element. */
const into = (box: DesignBox, point: DesignPoint) =>
  plus(turned(minus(point, middleOf(box)), -box.rotation), { x: box.width / 2, y: box.height / 2 });

const hits = ({ element, box }: DesignNode, at: DesignPoint, reach: number) => {
  const { width, height } = box;
  const inside = { x: 0, y: 0, width, height };
  const spot = { ...at, width: 0, height: 0 };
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
 * What is under a point, from what the page holds to the element on top. `reach` is how far from a
 * thin or tiny element a click still counts, in units of the page.
 */
export function nodesAt(
  nodes: ReadonlyArray<DesignNode>,
  point: DesignPoint,
  reach: number,
): ReadonlyArray<DesignNode> {
  for (const node of nodes.toReversed()) {
    if (node.element.props.hidden === true) continue;
    const at = into(node.box, point);
    const isHit = hits(node, at, reach);
    if (isHit || !node.clips) {
      const deeper = nodesAt(node.children, at, reach);
      if (deeper.length > 0) return [node, ...deeper];
    }
    if (isHit && node.element.type !== "group") return [node];
  }
  return [];
}

/** The element a click picks: a group goes as one, unless something in it was picked already. */
export function pickedNode(
  tree: DesignTree,
  under: ReadonlyArray<DesignNode>,
  selected: string | null,
): DesignNode | null {
  const group = under.find(({ element }) => element.type === "group");
  const isEntered =
    group !== undefined &&
    selected !== null &&
    selected !== group.element.id &&
    isInside(tree, selected, group.element.id);
  return (isEntered ? undefined : group) ?? under.at(-1) ?? null;
}

/** The frame, or else the page, that takes what is put down at `point`. */
export function holderAt(tree: DesignTree, point: DesignPoint, moving?: string): string {
  const deepest = (nodes: ReadonlyArray<DesignNode>, at: DesignPoint): string | null => {
    for (const { element, box, children } of nodes.toReversed()) {
      const { hidden, locked } = element.props;
      if (element.type !== "frame" || element.id === moving) continue;
      if (hidden === true || locked === true) continue;
      const inside = into(box, at);
      const spot = { ...inside, width: 0, height: 0 };
      if (contains({ x: 0, y: 0, width: box.width, height: box.height }, spot)) {
        return deepest(children, inside) ?? element.id;
      }
    }
    return null;
  };
  return deepest(tree.top, point) ?? tree.page;
}
