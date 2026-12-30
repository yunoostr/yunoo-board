/** The screens of a page and the links between them, as they are drawn. */
import { type DesignLink, designLinkOf, isDesignScreen } from "@yunoo/shared/designScreens";

import type { DesignNode, DesignTree } from "../designTree";
import type { DesignRect } from "../designView";
import { shownIn } from "../mask/maskNode";

/** The screens of the page, from back to front. */
export const screensOf = ({ top }: DesignTree): ReadonlyArray<DesignNode> =>
  top.filter(({ element }) => isDesignScreen(element));

/** What the page itself holds that `id` is, or is in. */
export function topOf(tree: DesignTree, id: string): string | null {
  const element = tree.nodes.get(id)?.element;
  if (element === undefined) return null;
  return element.parentId === null || element.parentId === tree.page
    ? id
    : topOf(tree, element.parentId);
}

interface LinkedNode {
  readonly node: DesignNode;
  readonly link: DesignLink;
}
/** The linked elements among `nodes` and all they hold, except what is hidden or not drawn itself. */
export const linkedAmong = (nodes: ReadonlyArray<DesignNode>): ReadonlyArray<LinkedNode> =>
  nodes.flatMap((node) => {
    if (node.element.props.hidden === true) return [];
    const link = designLinkOf(node.element.props);
    // Shapes that are combined into one, or that cut the others, are not there to press.
    const { children, mask } = node.combined?.node ?? node;
    const inside = linkedAmong(shownIn(children, mask));
    return link === null ? inside : [{ node, link }, ...inside];
  });

/** A curve from the side of a place to the side of another that faces it, in the page's units. */
export function curveBetween(from: DesignRect, to: DesignRect, bend: number) {
  const way = to.x + to.width / 2 >= from.x + from.width / 2 ? 1 : -1;
  const start = { x: way === 1 ? from.x + from.width : from.x, y: from.y + from.height / 2 };
  const end = { x: way === 1 ? to.x : to.x + to.width, y: to.y + to.height / 2 };
  const turn = way * Math.max(bend, Math.abs(end.x - start.x) / 2);
  return {
    way,
    start,
    end,
    path: `M${start.x} ${start.y}C${start.x + turn} ${start.y} ${end.x - turn} ${end.y} ${end.x} ${end.y}`,
  } as const;
}
