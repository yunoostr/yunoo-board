/** A `mask`: one of the shapes it holds is not drawn, and cuts all the others along its edge. */
import type { DesignElement, DesignProps } from "@yunoo/contracts";

import { designAreaOf } from "./designCombine.ts";
import { isCombinable } from "./designElement.ts";
import { compareDesignSiblings } from "./designOrder.ts";
import { designPathBounds } from "./designPath.ts";

/**
 * Which of what a mask holds cuts the others: the one that says so, or else the shape in front.
 * `held` goes from back to front. A hidden one is still that shape, and cuts nothing.
 */
export const maskShapeOf = <Held extends Pick<DesignElement, "type" | "props">>(
  held: ReadonlyArray<Held>,
): Held | undefined => {
  const shapes = held.filter(({ type }) => isCombinable(type));
  return shapes.find(({ props }) => props.cuts === true) ?? shapes.at(-1);
};

const numberOr = (value: DesignProps[string] | undefined, other: number) =>
  typeof value === "number" ? value : other;

/**
 * The elements with a group in the place of each mask, for an app that knows none: a frame around the
 * shape cuts the others there, along straight sides. Combinations are paths by then.
 */
export function withoutMasks(elements: ReadonlyArray<DesignElement>): ReadonlyArray<DesignElement> {
  if (!elements.some(({ type }) => type === "mask")) return elements;
  const held = new Map<string, Array<DesignElement>>();
  for (const element of elements) {
    if (element.parentId === null) continue;
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element]);
    else siblings.push(element);
  }
  const changed = new Map<string, DesignElement>();
  for (const mask of elements) {
    if (mask.type !== "mask") continue;
    changed.set(mask.id, { ...(changed.get(mask.id) ?? mask), type: "group" });
    const siblings = (held.get(mask.id) ?? []).sort(compareDesignSiblings);
    const shape = maskShapeOf(siblings);
    const area = shape && designAreaOf(shape, null);
    const bounds = area && designPathBounds(area.path);
    if (shape === undefined || !bounds) continue;
    const isUpright = numberOr(shape.props.rotation, 0) === 0;
    const { corners } = shape.props;
    changed.set(shape.id, {
      ...shape,
      type: "frame",
      props: { ...bounds, ...(isUpright && corners !== undefined && { corners }) },
    });
    for (const other of siblings) {
      if (other === shape) continue;
      const { props } = other;
      const x = numberOr(props.x, 0) - bounds.x;
      const y = numberOr(props.y, 0) - bounds.y;
      changed.set(other.id, { ...other, parentId: shape.id, props: { ...props, x, y } });
    }
  }
  return elements.map((element) => changed.get(element.id) ?? element);
}
