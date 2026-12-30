/** What a combination looks like: a path, drawn in the place of the shapes it holds. */
import type { DesignElement } from "@yunoo/contracts";
import {
  combinationBox,
  combinedAs,
  type CombinedShape,
  combineMemory,
  combineOperationOf,
  type DesignArea,
  designAreaOf,
  type DesignCombined,
  isCombined,
} from "@yunoo/shared/designCombine";

import {
  type DesignBox,
  middleOf,
  minus,
  PAGE_SPACE,
  placeIn,
  plus,
  turned,
  uprightAround,
} from "../designGeometry";
import type { DesignNode } from "../designTree";
import type { DesignRect } from "../designView";
import { shownIn } from "../mask/maskNode";

export interface CombinedNode {
  /**
   * The path, as if it was in the file: under the same id, and beside the same elements. A group when
   * the shapes are not combined.
   */
  readonly node: DesignNode;
  readonly result: DesignCombined;
}

/** What the shapes of a combination cover, each in the space inside it. */
export const areasOf = (held: ReadonlyArray<DesignNode>): ReadonlyArray<DesignArea> =>
  held.flatMap(({ element, combined }) => designAreaOf(element, combined?.result ?? null) ?? []);

/** They are combined again only when one of them changes. */
const combineShapes = combineMemory();
/** The shapes of a combination, with what those that are one too make. */
export const heldIn = ({ children }: Pick<DesignNode, "children">): ReadonlyArray<CombinedShape> =>
  children.map((node) => ({ shape: node.element, made: node.combined?.result ?? null }));

const NOTHING: DesignRect = { x: 0, y: 0, width: 0, height: 0 };

/**
 * `makeNode` is that of the tree, for what is drawn; `outside` puts what is inside a box beside it.
 * `isOver` says when there is no time left to combine shapes in this go.
 */
export function combinedNode(
  element: DesignElement,
  children: ReadonlyArray<DesignNode>,
  makeNode: (drawn: DesignElement, children: ReadonlyArray<DesignNode>) => DesignNode,
  outside: (box: DesignBox, rect: DesignRect) => DesignBox,
  isOver: () => boolean,
): DesignNode {
  const result = combineShapes(heldIn({ children }), combineOperationOf(element.props), isOver);
  const drawn = combinedAs(element, result);
  if (!isCombined(result)) {
    const node = makeNode(drawn, children);
    return { ...node, element, combined: { node, result } };
  }
  const around = result.around ?? NOTHING;
  const box = combinationBox(element.props, result);
  const node = makeNode(drawn, []);
  // Shapes that leave nothing can still be found where they are.
  const outline = result.bounds === null ? outside(box, around) : node.box;
  const seen = result.bounds === null ? uprightAround(placeIn(PAGE_SPACE, outline)) : null;
  return {
    ...node,
    element,
    box,
    outline,
    children,
    extent: seen ?? node.extent,
    ink: seen ?? node.ink,
    combined: { node, result },
  };
}

/** The node with its box elsewhere, and what is drawn of it along. */
export function nodeAt(node: DesignNode, box: DesignBox): DesignNode {
  if (node.combined === undefined) return { ...node, box };
  const drawn = node.combined.node;
  const turn = box.rotation - node.box.rotation;
  const middle = plus(middleOf(box), turned(minus(middleOf(drawn.box), middleOf(node.box)), turn));
  const { width, height, rotation } = drawn.box;
  const at = {
    x: middle.x - width / 2,
    y: middle.y - height / 2,
    width,
    height,
    rotation: rotation + turn,
  };
  return { ...node, box, combined: { ...node.combined, node: { ...drawn, box: at } } };
}

/** Without the shapes that are not drawn, and with what each combination draws, for an export. */
export function asDrawn(node: DesignNode): DesignNode {
  if (node.combined !== undefined) return asDrawn(node.combined.node);
  const children = shownIn(node.children, node.mask).map(asDrawn);
  return children.length === node.children.length &&
    children.every((child, index) => child === node.children[index])
    ? node
    : { ...node, children };
}
