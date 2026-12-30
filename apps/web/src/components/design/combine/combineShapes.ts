/** Makes one shape of several, changes how, and turns the result into a path of its own. */
import type { DesignElements } from "@yunoo/client-runtime/state/design";
import {
  DESIGN_LIMITS,
  type DesignCombineOperation,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import { combineDesignAreas, type DesignCombined } from "@yunoo/shared/designCombine";
import { renamedPart } from "@yunoo/shared/designCopies";
import { isCombinable } from "@yunoo/shared/designElement";
import * as Struct from "effect/Struct";

import { asOneBatch, holdTogether, movable, outermost, treeAfter } from "../designArrange";
import { createAll, deleteOf, heldBy, updateOf } from "../designChanges";
import type { DesignNode, DesignTree } from "../designTree";
import { areasOf } from "./combinedNode";

type Operations = ReadonlyArray<DesignOperation>;
type Ids = ReadonlyArray<string>;

export const COMBINE_OPERATIONS = ["unite", "subtract", "intersect", "exclude"] as const;

/** Whether all of them are shapes a hand may change, and there are several. */
export function canCombine(tree: DesignTree, ids: Ids): boolean {
  const nodes = outermost(tree, ids);
  return (
    nodes.length > 1 &&
    nodes.length <= DESIGN_LIMITS.combinedShapes &&
    nodes.length === movable(tree, ids).length &&
    nodes.every(({ element }) => isCombinable(element.type) && element.props.hidden !== true)
  );
}

/** What a combination takes from the shape at the back, the one that others are taken out of. */
const LOOKS = ["fills", "strokes", "effects", "opacity", "blend"] as const;

/** Puts shapes into a new combination that takes their place, each where it is. */
export function combine(
  tree: DesignTree,
  ids: Ids,
  { id, operation }: { readonly id: string; readonly operation: DesignCombineOperation },
  seenRevision: number,
): Operations {
  const [back] = movable(tree, ids);
  if (back === undefined || !canCombine(tree, ids)) return [];
  const looks: DesignProps = Struct.pick(
    back.element.props,
    LOOKS.filter((setting) => Object.hasOwn(back.element.props, setting)),
  );
  return holdTogether(
    tree,
    ids,
    { id, type: "combination", props: { ...looks, operation } },
    seenRevision,
  );
}

/** What a combination would be with each operation, in their order. */
export const combinedEachWay = ({ children }: DesignNode): ReadonlyArray<DesignCombined> =>
  combineDesignAreas(areasOf(children), COMBINE_OPERATIONS);

/** What the chosen shapes would be together, as a combination that is not there yet. */
export function previewed(tree: DesignTree, ids: Ids): DesignNode | null {
  const id = "combined";
  const operations = combine(tree, ids, { id, operation: "unite" }, 0);
  return operations.length === 0 ? null : (treeAfter(tree, operations).nodes.get(id) ?? null);
}

const pointsIn = ({ path }: DesignCombined) =>
  path.reduce((sum, { points }) => sum + points.length, 0);

/** Why a combination cannot be turned into a path: it could not be worked out, or shows nothing. */
export function flattenProblem({ combined }: DesignNode): "failed" | "empty" | "large" | null {
  if (combined === undefined || combined.result.hasFailed) return "failed";
  if (combined.result.bounds === null) return "empty";
  const { data } = combined.node.element.props;
  return typeof data !== "string" ||
    data.length > DESIGN_LIMITS.pathLength ||
    pointsIn(combined.result) > DESIGN_LIMITS.pathPoints
    ? "large"
    : null;
}

/**
 * Puts a path that looks the same in the place of a combination and of its shapes. `saved` has the
 * copies of its component: those with colors of their own for it keep them.
 */
export function flatten(
  tree: DesignTree,
  saved: DesignElements,
  node: DesignNode,
  id: string,
  seenRevision: number,
): Operations {
  if (node.combined === undefined || flattenProblem(node) !== null) return [];
  const { element } = node;
  const holder = element.parentId ?? tree.page;
  const index = heldBy(tree, holder).findIndex((sibling) => sibling.id === element.id);
  const { props } = node.combined.node.element;
  const copies = [...saved.values()].flatMap((copy) => {
    const patch = renamedPart(copy, element.id, id);
    return patch === null ? [] : [updateOf(copy, patch)];
  });
  return [
    ...asOneBatch(tree, [
      ...createAll(tree, holder, [{ id, type: "path", props }], index),
      deleteOf(element, seenRevision),
    ]),
    ...copies,
  ];
}

/** What `operations` draw, with a path in the place of each combination, for a server that knows none. */
export function drawnAlone(tree: DesignTree, operations: Operations): Operations {
  if (!operations.some((each) => each.type === "create" && each.elementType === "combination")) {
    return operations;
  }
  const { nodes } = treeAfter(tree, operations);
  const inside = new Set<string>();
  const enter = ({ children }: DesignNode) => {
    for (const child of children) {
      inside.add(child.element.id);
      enter(child);
    }
  };
  for (const node of nodes.values()) if (node.combined !== undefined) enter(node);
  return operations.flatMap((operation): Operations => {
    if (operation.type !== "create") return [operation];
    if (inside.has(operation.id)) return [];
    const path = nodes.get(operation.id)?.combined?.node.element;
    return [
      path === undefined ? operation : { ...operation, elementType: path.type, props: path.props },
    ];
  });
}
