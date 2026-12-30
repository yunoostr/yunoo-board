/** Makes one shape of several, changes how, and turns the result into a path of its own. */
import {
  DESIGN_LIMITS,
  type DesignCombineOperation,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import {
  combineDesignShapes,
  COMBINED_LOOKS,
  type DesignCombined,
  isCombined,
} from "@yunoo/shared/designCombine";
import { isDesignComponent } from "@yunoo/shared/designCopies";
import { isCombinable } from "@yunoo/shared/designElement";
import { designFormatOf } from "@yunoo/shared/designLibrary";
import * as Struct from "effect/Struct";

import { asOneBatch, holdTogether, movable, outermost, treeAfter } from "../designArrange";
import { createAll, deleteOf, heldBy } from "../designChanges";
import { goingOnTo } from "../designLines";
import { entriesOf } from "../designPaint";
import { type DesignNode, type DesignTree, isInside } from "../designTree";
import { heldIn } from "./combinedNode";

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
    COMBINED_LOOKS.filter((setting) => Object.hasOwn(back.element.props, setting)),
  );
  return holdTogether(
    tree,
    ids,
    { id, type: "combination", props: { ...looks, operation } },
    seenRevision,
  );
}

/** What a combination would be with each operation, in their order. */
export const combinedEachWay = (node: DesignNode): ReadonlyArray<DesignCombined> =>
  combineDesignShapes(heldIn(node), COMBINE_OPERATIONS);

/** What the chosen shapes would be together, as a combination that is not there yet. */
export function previewed(tree: DesignTree, ids: Ids): DesignNode | null {
  const id = "combined";
  const operations = combine(tree, ids, { id, operation: "unite" }, 0);
  return operations.length === 0 ? null : (treeAfter(tree, operations).nodes.get(id) ?? null);
}

const pointsIn = ({ path }: DesignCombined) =>
  path.reduce((sum, { points }) => sum + points.length, 0);

/** Why a combination cannot be turned into a path: it is not worked out, or shows nothing. */
export function flattenProblem({
  combined,
}: DesignNode): "failed" | "pending" | "empty" | "large" | null {
  if (combined === undefined || combined.result.hasFailed) return "failed";
  if (combined.result.isPending) return "pending";
  if (combined.result.bounds === null) return "empty";
  const { data } = combined.node.element.props;
  return typeof data !== "string" ||
    data.length > DESIGN_LIMITS.pathLength ||
    pointsIn(combined.result) > DESIGN_LIMITS.pathPoints
    ? "large"
    : null;
}

/**
 * Puts a path that looks the same in the place of a combination and of its shapes. The lines that hang
 * on it go to the path.
 */
export function flatten(
  tree: DesignTree,
  node: DesignNode,
  id: string,
  seenRevision: number,
): Operations {
  if (node.combined === undefined || flattenProblem(node) !== null) return [];
  const { element } = node;
  const holder = element.parentId ?? tree.page;
  const index = heldBy(tree, holder).findIndex((sibling) => sibling.id === element.id);
  const isInComponent = [...tree.nodes.values()].some(
    (each) => isDesignComponent(each.element) && isInside(tree, element.id, each.element.id),
  );
  // Copies go on calling it as they did, so the colors they give it stay.
  const part = isInComponent ? { part: element.id } : {};
  const props = { ...part, ...node.combined.node.element.props };
  return asOneBatch(tree, [
    ...goingOnTo(tree, element.id, id),
    ...createAll(tree, holder, [{ id, type: "path", props }], index),
    deleteOf(element, seenRevision),
  ]);
}

/** Without the settings that came with masks and the pencil: a server refuses those it does not know. */
function plainProps({ cuts: _, strokes, ...props }: DesignProps): DesignProps {
  if (strokes === undefined) return props;
  return {
    ...props,
    strokes: Object.fromEntries(
      entriesOf(strokes).map(({ id, settings: { isRound: _round, ...stroke } }) => [id, stroke]),
    ),
  };
}

/**
 * What `operations` draw, for a server that knows no combination and no mask: a path in the place of
 * the first, and all that the second holds.
 */
export function drawnAlone(tree: DesignTree, asked: Operations): Operations {
  const operations = asked.map((each) =>
    each.type === "create" ? { ...each, props: plainProps(each.props) } : each,
  );
  if (!operations.some((each) => each.type === "create" && designFormatOf(each.elementType) === 4))
    return operations;
  // However long it takes: what is sent stays as it is.
  const { nodes } = treeAfter(tree, operations, () => false);
  const inside = new Set<string>();
  const enter = ({ children }: DesignNode) => {
    for (const child of children) {
      inside.add(child.element.id);
      enter(child);
    }
  };
  for (const node of nodes.values()) {
    if (node.combined !== undefined && isCombined(node.combined.result)) enter(node);
  }
  return operations.flatMap((operation): Operations => {
    if (operation.type !== "create") return [operation];
    if (inside.has(operation.id)) return [];
    if (operation.elementType === "mask") return [{ ...operation, elementType: "group" }];
    const drawn = nodes.get(operation.id)?.combined?.node.element;
    return [
      drawn === undefined
        ? operation
        : { ...operation, elementType: drawn.type, props: drawn.props },
    ];
  });
}
