/** The shape of a mask, as the others beside it are cut. */
import type { DesignProps } from "@yunoo/contracts";
import { designAreaOf, type DesignCombined } from "@yunoo/shared/designCombine";
import { maskShapeOf } from "@yunoo/shared/designMask";
import { type DesignPath, designPathBounds, writeDesignPath } from "@yunoo/shared/designPath";
import type { CSSProperties } from "react";

import type { DesignNode } from "../designTree";
import type { DesignPoint, DesignRect } from "../designView";
import { isInPath } from "../pen/pathShape";

export interface DesignMask {
  /** The id of the shape. It is not drawn. */
  readonly shape: string;
  /** In the space inside the mask, as all that follows. */
  readonly path: DesignPath;
  readonly d: string;
  readonly isEvenOdd: boolean;
  readonly bounds: DesignRect;
}

type Edge = Omit<DesignMask, "shape">;
/** By the settings of the shape, which the copies of a component have in common. */
const known = new WeakMap<
  DesignProps,
  { readonly made: DesignCombined | null; readonly edge: Edge | null }
>();
function edgeOf({ element, combined }: DesignNode): Edge | null {
  const { props } = element;
  const made = combined?.result ?? null;
  const before = known.get(props);
  if (before !== undefined && before.made === made) return before.edge;
  const area = designAreaOf(element, made);
  const bounds = area && designPathBounds(area.path);
  const edge = area && bounds && { ...area, d: writeDesignPath(area.path), bounds };
  known.set(props, { made, edge });
  return edge;
}
/** Undefined when nothing cuts: the shape is hidden, or there is none. */
export function maskOf(children: ReadonlyArray<DesignNode>): DesignMask | undefined {
  const shape = maskShapeOf(children.map(({ element }) => element));
  const node = children.find(({ element }) => element === shape);
  const edge = node === undefined ? null : edgeOf(node);
  return node && edge ? { ...edge, shape: node.element.id } : undefined;
}

/** What of `children` is drawn. */
export const shownIn = (
  children: ReadonlyArray<DesignNode>,
  mask: DesignMask | undefined,
): ReadonlyArray<DesignNode> =>
  mask === undefined ? children : children.filter(({ element }) => element.id !== mask.shape);

export const isInMask = ({ path, isEvenOdd }: DesignMask, point: DesignPoint) =>
  isInPath(path, isEvenOdd ? "evenodd" : "nonzero", point);

export const maskStyle = (mask: DesignMask | undefined): CSSProperties | undefined =>
  mask && { clipPath: `path(${mask.isEvenOdd ? "evenodd" : "nonzero"}, "${mask.d}")` };
