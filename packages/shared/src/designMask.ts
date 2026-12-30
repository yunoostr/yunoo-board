/** A `mask`: one of the shapes it holds is not drawn, and cuts all the others along its edge. */
import { DESIGN_LIMITS, type DesignElement, type DesignProps } from "@yunoo/contracts";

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
 * shape cuts the others there, along straight sides. Combinations are paths by then, or groups, which
 * cut nothing: `whole` says which were shapes.
 */
export function withoutMasks(
  elements: ReadonlyArray<DesignElement>,
  whole: ReadonlyArray<DesignElement> = elements,
): ReadonlyArray<DesignElement> {
  if (!elements.some(({ type }) => type === "mask")) return elements;
  const held = new Map<string, Array<DesignElement>>();
  for (const element of elements) {
    if (element.parentId === null) continue;
    const siblings = held.get(element.parentId);
    if (siblings === undefined) held.set(element.parentId, [element]);
    else siblings.push(element);
  }
  const typeOf = new Map(whole.map(({ id, type }) => [id, type]));
  const changed = new Map<string, DesignElement>();
  // The copies of a component read its paths again: past what a file may hold, nothing is cut.
  let letters = 0;
  for (const mask of elements) {
    if (mask.type !== "mask") continue;
    changed.set(mask.id, { ...(changed.get(mask.id) ?? mask), type: "group" });
    const siblings = (held.get(mask.id) ?? []).sort(compareDesignSiblings);
    const chosen = maskShapeOf(
      siblings.map((each) => ({
        id: each.id,
        type: typeOf.get(each.id) ?? each.type,
        props: each.props,
      })),
    );
    const shape = siblings.find(({ id }) => id === chosen?.id);
    letters += typeof shape?.props.data === "string" ? shape.props.data.length : 0;
    const area = shape && letters <= DESIGN_LIMITS.fileBytes ? designAreaOf(shape, null) : null;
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
      // One that is a mask too may be a group by now.
      const now = changed.get(other.id) ?? other;
      const { props } = now;
      const x = numberOr(props.x, 0) - bounds.x;
      const y = numberOr(props.y, 0) - bounds.y;
      changed.set(other.id, { ...now, parentId: shape.id, props: { ...props, x, y } });
    }
  }
  return elements.map((element) => changed.get(element.id) ?? element);
}
