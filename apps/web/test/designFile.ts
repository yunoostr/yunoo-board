import type { DesignElements } from "@yunoo/client-runtime/state/design";
import { DesignElementId, type DesignProps } from "@yunoo/contracts";

import { type DesignTree, designTree, placeOf } from "~/components/design/designTree";

export type Drawn = readonly [
  id: string,
  parentId: string | null,
  type: string,
  props: DesignProps,
];

/** A page and what is drawn on it, each in front of the one before. */
export const fileOf = (...drawn: ReadonlyArray<Drawn>): DesignElements =>
  new Map(
    [["page", null, "page", {}] as Drawn, ...drawn].map(([id, parentId, type, props], index) => [
      id,
      {
        id: DesignElementId.make(id),
        parentId: parentId === null ? null : DesignElementId.make(parentId),
        order: `a${index}`,
        type,
        version: 1,
        props,
      },
    ]),
  );
export const treeOf = (elements: DesignElements) => designTree(elements, "page", 0, () => false);
export const at = (tree: DesignTree, id: string) => placeOf(tree, tree.nodes.get(id)!);
