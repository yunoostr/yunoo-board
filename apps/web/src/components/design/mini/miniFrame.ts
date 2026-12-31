import { uprightAround } from "../designGeometry";
import { type DesignNode, type DesignTree, outlinePlace } from "../designTree";
import { boundsOf, type DesignCamera, type DesignSize, fitted } from "../designView";

/** Below this, a screen shows no more than its colors: what is inside it is shown instead. */
const READABLE = 0.16;

/**
 * Where to look at a page from, to see what a bot does there: at the largest thing around `id` that
 * can still be read this small, so the view stays still while a screen is drawn.
 */
export function miniFrame(tree: DesignTree, id: string, size: DesignSize): DesignCamera | null {
  const around: Array<DesignNode> = [];
  for (let node = tree.nodes.get(id); node !== undefined;) {
    around.unshift(node);
    node = tree.nodes.get(node.element.parentId ?? "");
  }
  const views = around.map((node) => fitted(uprightAround(outlinePlace(tree, node)), size));
  const page = boundsOf(tree.top.map(({ extent }) => extent));
  return (
    views.find(({ zoom }) => zoom >= READABLE) ??
    views.at(-1) ??
    (page === null ? null : fitted(page, size))
  );
}
