import { mapDesignPath, writeDesignPath } from "@yunoo/shared/designPath";

import { ontoPage } from "../designGeometry";
import { type DesignNode, type DesignTree, spaceOf } from "../designTree";
import { areasOf } from "./combinedNode";

const hidesShapes = ({ combined, mask }: DesignNode) =>
  combined !== undefined || mask !== undefined;
/** The combination or the mask that is chosen, or the one that holds what is. */
const around = (tree: DesignTree, nodes: ReadonlyArray<DesignNode>): DesignNode | null => {
  const [only, ...others] = nodes;
  if (only === undefined || others.length > 0) return null;
  if (hidesShapes(only)) return only;
  const holder = tree.nodes.get(only.element.parentId ?? "");
  return holder === undefined || !hidesShapes(holder) ? null : holder;
};

/**
 * The shapes of a combination and the one of a mask, which the drawing itself does not show: thin
 * lines at any zoom.
 */
export function CombinedOutlines({
  tree,
  selected,
}: {
  readonly tree: DesignTree;
  readonly selected: ReadonlyArray<DesignNode>;
}) {
  const node = around(tree, selected);
  if (node === null) return null;
  const space = spaceOf(tree, node.element.id);
  const outlines = (node.mask === undefined ? areasOf(node.children) : [node.mask]).map(
    ({ path }) => writeDesignPath(mapDesignPath(path, (point) => ontoPage(space, point))),
  );
  return (
    <svg
      aria-hidden
      data-design-combined
      className="pointer-events-none absolute size-px overflow-visible"
    >
      <path
        d={outlines.join("")}
        vectorEffect="non-scaling-stroke"
        strokeWidth={1}
        strokeDasharray="3 3"
        fill="none"
        className="stroke-primary"
        style={{ transform: "scale(var(--design-zoom))" }}
      />
    </svg>
  );
}
