/** Cuts elements along one of them, and gives them back whole. */
import type { DesignOperation, DesignProps } from "@yunoo/contracts";
import { maskShapeOf } from "@yunoo/shared/designMask";

import { asOneBatch, canHoldTogether, holdTogether, movable, outermost } from "../designArrange";
import { updateOf } from "../designChanges";
import type { DesignNode, DesignTree } from "../designTree";

type Ids = ReadonlyArray<string>;

/** The one in front that can cut, whatever a mask it was in before says. */
const shapeAmong = (nodes: ReadonlyArray<DesignNode>) =>
  maskShapeOf(
    nodes.map(({ element }) => {
      const props: DesignProps = { ...element.props, cuts: false };
      return { ...element, props };
    }),
  );

/** Whether one of them can cut the others, and a hand may change them all. */
export function canMask(tree: DesignTree, ids: Ids): boolean {
  const nodes = movable(tree, ids);
  const shape = shapeAmong(nodes);
  return (
    nodes.length > 1 &&
    nodes.length === outermost(tree, ids).length &&
    shape !== undefined &&
    shape.props.hidden !== true &&
    canHoldTogether(tree, ids)
  );
}

/** Puts elements into a new mask, each where it is: the shape in front cuts the others. */
export function mask(
  tree: DesignTree,
  ids: Ids,
  id: string,
  seenRevision: number,
): ReadonlyArray<DesignOperation> {
  if (!canMask(tree, ids)) return [];
  const nodes = movable(tree, ids);
  const shape = shapeAmong(nodes);
  const said = nodes.flatMap(({ element }) => {
    if (element.id === shape?.id) return [updateOf(element, { cuts: true })];
    return element.props.cuts === true ? [updateOf(element, { cuts: null })] : [];
  });
  return asOneBatch(tree, [
    ...holdTogether(tree, ids, { id, type: "mask", props: {} }, seenRevision),
    ...said,
  ]);
}
