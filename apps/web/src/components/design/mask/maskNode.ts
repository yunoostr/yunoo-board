/** The shape of a mask, as the others beside it are cut. */
import { designAreaOf } from "@yunoo/shared/designCombine";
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

/** By its shape: the rest moves in it without this being worked out again. */
const known = new WeakMap<DesignNode, DesignMask | null>();
/** Undefined when nothing cuts: the shape is hidden, or there is none. */
export function maskOf(children: ReadonlyArray<DesignNode>): DesignMask | undefined {
  const shape = maskShapeOf(children.map(({ element }) => element));
  const node = children.find(({ element }) => element === shape);
  if (node === undefined) return undefined;
  const before = known.get(node);
  if (before !== undefined) return before ?? undefined;
  const area = designAreaOf(node.element, node.combined?.result ?? null);
  const bounds = area && designPathBounds(area.path);
  const mask =
    area === null || bounds === null
      ? null
      : {
          shape: node.element.id,
          path: area.path,
          d: writeDesignPath(area.path),
          isEvenOdd: area.isEvenOdd,
          bounds,
        };
  known.set(node, mask);
  return mask ?? undefined;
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
