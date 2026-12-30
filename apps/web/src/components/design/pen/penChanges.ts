/** The operations of what the pen does: the points of a path in the box they then cover. */
import type { DesignOperation, DesignProps } from "@yunoo/contracts";
import { type DesignPath, fittedDesignPath, mapDesignPath } from "@yunoo/shared/designPath";

import { createIn, inkOn, updateOf, withGroupsStill } from "../designChanges";
import { intoSpace, minus, ontoPage, turned } from "../designGeometry";
import { type DesignTree, layoutAround, spaceOf } from "../designTree";
import type { DesignPoint } from "../designView";
import { pathShape } from "./pathShape";
import { movedPoint, type PenPoint, pointAtPlace } from "./penPath";

export interface PenChange {
  readonly operations: ReadonlyArray<DesignOperation>;
  /** The `data` it leaves, by which the points are known to be the same later. */
  readonly data: string;
}

const PLACE = ["x", "y", "width", "height", "data"] as const;
/**
 * Other points in a path, everything else of it where it was. In a frame that lays out what it holds,
 * the place is the frame's to give and is not written.
 */
export function repath(tree: DesignTree, id: string, path: DesignPath): PenChange {
  const node = tree.nodes.get(id);
  if (node === undefined) return { operations: [], data: "" };
  const { element, box } = node;
  const fitted = fittedDesignPath(path, box);
  const isLaidOut = layoutAround(tree, element) !== null;
  const props: DesignProps = Object.fromEntries(
    PLACE.filter(
      (key) => fitted[key] !== element.props[key] && !(isLaidOut && (key === "x" || key === "y")),
    ).map((key) => [key, fitted[key]]),
  );
  const operations = Object.keys(props).length === 0 ? [] : [updateOf(element, props)];
  return {
    operations: withGroupsStill(tree, operations, [element.parentId ?? tree.page]),
    data: fitted.data,
  };
}

/** A new path from points of the page. */
export function drawPath(
  tree: DesignTree,
  holder: string,
  id: string,
  path: DesignPath,
  stroke: DesignProps = { width: 2 },
): PenChange {
  const space = spaceOf(tree, holder);
  const inside = mapDesignPath(path, (point) => intoSpace(space, point));
  const fitted = fittedDesignPath(inside, { x: 0, y: 0 });
  const strokes = { base: { order: "a0", color: inkOn(tree, holder), ...stroke } };
  return {
    operations: createIn(tree, holder, id, "path", { ...fitted, strokes }),
    data: fitted.data,
  };
}

/** Where a point is in what holds the path, as the panel says places. */
export function placeInHolder(tree: DesignTree, id: string, at: PenPoint): DesignPoint | null {
  const element = tree.nodes.get(id)?.element;
  const point = element && pointAtPlace(pathShape(element).path, at);
  return element === undefined || point === undefined
    ? null
    : intoSpace(spaceOf(tree, element.parentId), ontoPage(spaceOf(tree, id), point));
}
/** The path with a point at a place of what holds it. */
export function withPlace(
  tree: DesignTree,
  id: string,
  at: PenPoint,
  place: DesignPoint,
): DesignPath | null {
  const node = tree.nodes.get(id);
  const now = placeInHolder(tree, id, at);
  if (node === undefined || now === null) return null;
  const by = turned(minus(place, now), -node.box.rotation);
  return movedPoint(pathShape(node.element).path, at, by);
}
