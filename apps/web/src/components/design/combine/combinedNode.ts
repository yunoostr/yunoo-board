/** What a combination looks like: a path, drawn in the place of the shapes it holds. */
import type { DesignElement, DesignProps } from "@yunoo/contracts";
import {
  combinationBox,
  combineBudget,
  combineDesignShapes,
  combinedPath,
  combineOperationOf,
  type DesignArea,
  designAreaOf,
  type DesignCombined,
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

export interface CombinedNode {
  /** The path, as if it was in the file: under the same id, and beside the same elements. */
  readonly node: DesignNode;
  readonly result: DesignCombined;
}

/** What the shapes of a combination cover, each in the space inside it. */
export const areasOf = (held: ReadonlyArray<DesignNode>): ReadonlyArray<DesignArea> =>
  held.flatMap(({ element, combined }) => designAreaOf(element, combined?.result ?? null) ?? []);

let budget = combineBudget("page");
/** What the combinations of one page may take in all, so that one with too many still opens. */
export const renewCombineBudget = () => {
  budget = combineBudget("page");
};

/** By the shape at the back: they are combined again only when one of them changes. */
const known = new WeakMap<
  DesignNode,
  {
    readonly held: ReadonlyArray<DesignNode>;
    readonly operation: string;
    readonly made: DesignCombined;
  }
>();
function combined(props: DesignProps, held: ReadonlyArray<DesignNode>): DesignCombined {
  const operation = combineOperationOf(props);
  const [back] = held;
  const before = back && known.get(back);
  if (
    before?.operation === operation &&
    before.held.length === held.length &&
    before.held.every((node, index) => node === held[index])
  ) {
    return before.made;
  }
  const made = combineDesignShapes(
    held.map((node) => ({ shape: node.element, made: node.combined?.result ?? null })),
    operation,
    budget,
  );
  if (back !== undefined) known.set(back, { held, operation, made });
  return made;
}

const NOTHING: DesignRect = { x: 0, y: 0, width: 0, height: 0 };

/** `makeNode` is that of the tree, for the path; `outside` puts what is inside a box beside it. */
export function combinedNode(
  element: DesignElement,
  children: ReadonlyArray<DesignNode>,
  makeNode: (path: DesignElement) => DesignNode,
  outside: (box: DesignBox, rect: DesignRect) => DesignBox,
): DesignNode {
  const result = combined(element.props, children);
  const around = result.around ?? NOTHING;
  const box = combinationBox(element.props, result);
  const node = makeNode(combinedPath(element, result));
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

/** With a path in the place of each combination, for what only knows how to draw. */
export function asDrawn(node: DesignNode): DesignNode {
  if (node.combined !== undefined) return node.combined.node;
  const children = node.children.map(asDrawn);
  return children.every((child, index) => child === node.children[index])
    ? node
    : { ...node, children };
}
