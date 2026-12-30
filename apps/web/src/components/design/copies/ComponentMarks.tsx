import {
  holdsDesignStates,
  isDesignComponent,
  isDesignCopy,
  readCopyPart,
} from "@yunoo/shared/designCopies";
import type { CSSProperties, ReactNode } from "react";

import { uprightAround } from "../designGeometry";
import { placedOnScreen } from "../DesignSelection";
import { type DesignNode, type DesignTree, outlinePlace } from "../designTree";
import { COMPONENT_COLOR } from "./designCopies";

/** Whether an element is a component, holds the states of one, or is a copy or a part of a copy. */
export const isOfComponent = ({ element }: DesignNode): boolean =>
  isDesignComponent(element) ||
  holdsDesignStates(element) ||
  isDesignCopy(element) ||
  readCopyPart(element.id) !== null;

const COLORED: CSSProperties & Readonly<Record<"--primary", string>> = {
  "--primary": COMPONENT_COLOR,
};
/** What is selected is drawn in the color of the components when it belongs to one. */
export function ComponentColor({
  isOn,
  children,
}: {
  readonly isOn: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="contents" style={isOn ? COLORED : undefined}>
      {children}
    </div>
  );
}

const componentsIn = (nodes: ReadonlyArray<DesignNode>): ReadonlyArray<DesignNode> =>
  nodes.flatMap((node) => {
    const { element, children } = node;
    // What a copy shows of its component has nothing to mark.
    if (element.props.hidden === true || isDesignCopy(element)) return [];
    // One outline goes around all the states.
    if (holdsDesignStates(element)) return [node];
    const inside = componentsIn(children);
    return isDesignComponent(element) ? [node, ...inside] : inside;
  });

/** The dashed outline of each component among `nodes`, in the layer of screen pixels. */
export function ComponentOutlines({
  tree,
  nodes,
}: {
  readonly tree: DesignTree;
  readonly nodes: ReadonlyArray<DesignNode>;
}) {
  return componentsIn(nodes).map((node) => (
    <div
      key={node.element.id}
      data-design-component={node.element.id}
      className="pointer-events-none absolute"
      style={placedOnScreen(outlinePlace(tree, node))}
    >
      <div
        className="absolute -inset-1 border border-dashed"
        style={{ borderColor: COMPONENT_COLOR }}
      />
    </div>
  ));
}

/** How far a curve leaves an edge at least before it turns, in pixels. */
const BEND = 32;

/**
 * From the component to the copy that is selected, when both are on the page. In the page itself, a
 * pixel and a half of the screen thick at any zoom.
 */
export function ComponentLink({
  tree,
  copy,
  zoom,
}: {
  readonly tree: DesignTree;
  readonly copy: DesignNode;
  readonly zoom: number;
}) {
  const { component } = copy.element.props;
  const original = typeof component === "string" ? tree.nodes.get(component) : undefined;
  if (original === undefined || !isDesignComponent(original.element)) return null;
  const holder = tree.nodes.get(original.element.parentId ?? "");
  const isState = holder !== undefined && holdsDesignStates(holder.element);
  const from = uprightAround(outlinePlace(tree, isState ? holder : original));
  const to = uprightAround(outlinePlace(tree, copy));
  const way = to.x + to.width / 2 >= from.x + from.width / 2 ? 1 : -1;
  const start = { x: way === 1 ? from.x + from.width : from.x, y: from.y + from.height / 2 };
  const end = { x: way === 1 ? to.x : to.x + to.width, y: to.y + to.height / 2 };
  const bend = way * Math.max(BEND / zoom, Math.abs(end.x - start.x) / 2);
  return (
    <svg
      aria-hidden
      data-design-link={copy.element.id}
      className="absolute top-0 left-0 overflow-visible"
      width={1}
      height={1}
    >
      <path
        d={`M${start.x} ${start.y}C${start.x + bend} ${start.y} ${end.x - bend} ${end.y} ${end.x} ${end.y}`}
        fill="none"
        stroke={COMPONENT_COLOR}
        strokeWidth={1.5 / zoom}
        strokeDasharray={`${5 / zoom} ${4 / zoom}`}
      />
    </svg>
  );
}
