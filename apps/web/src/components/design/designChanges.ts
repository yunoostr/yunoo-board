/**
 * The operations of what a hand does on the canvas. A gesture shows them on the elements that are
 * there and sends them when it ends, so what is seen while dragging is what is saved.
 */
import {
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import { patchDesignProps } from "@yunoo/shared/designElement";
import { type DesignSibling, placeDesignElements } from "@yunoo/shared/designOrder";
import * as Result from "effect/Result";

import {
  boxAt,
  cornerIn,
  type DesignHandle,
  type DesignPlace,
  type DesignSpace,
  intoSpace,
  lineEndAt,
  linePlace,
  resizedPlace,
  rounded,
  sizedPlace,
} from "./designGeometry";
import { editedRuns, measuredText, mergedText, newRuns, textOf } from "./designText";
import { type DesignNode, type DesignTree, placeOf, spaceOf } from "./designTree";
import { type DesignPoint, type DesignRect, drawnRect, type DesignSize } from "./designView";

type Operations = ReadonlyArray<DesignOperation>;

export type DesignShapeTool = "rectangle" | "ellipse" | "line" | "arrow" | "polygon" | "star";
export type DesignDrawTool = DesignShapeTool | "frame" | "text";

export const moveOf = (
  { id, version, parentId }: DesignElement,
  order: string,
  into = parentId,
): DesignOperation => ({ type: "move", id, expectedVersion: version, parentId: into, order });

/** The operations that give siblings the room `placeDesignElements` asks for. */
export const makeRoom = (
  siblings: ReadonlyArray<DesignElement>,
  moved: ReadonlyArray<DesignSibling>,
): Operations =>
  moved.flatMap(({ id, order }) => {
    const element = siblings.find((sibling) => sibling.id === id);
    return element === undefined ? [] : [moveOf(element, order)];
  });

export const updateOf = ({ id, version }: DesignElement, props: DesignProps): DesignOperation => ({
  type: "update",
  id,
  expectedVersion: version,
  props,
});

/** Refused when someone changed the element, or something in it, after `seenRevision`. */
export const deleteOf = (
  { id, version }: DesignElement,
  seenRevision: number,
): DesignOperation => ({
  type: "delete",
  id,
  expectedVersion: version,
  seenRevision,
});

export const heldBy = (tree: DesignTree, holder: string) =>
  (holder === tree.page ? tree.top : (tree.nodes.get(holder)?.children ?? [])).map(
    ({ element }) => element,
  );

/** A new element in front of all that `holder` has. */
export function createIn(
  tree: DesignTree,
  holder: string,
  id: string,
  elementType: string,
  props: DesignProps,
): Operations {
  const siblings = heldBy(tree, holder);
  const { orders, moved } = placeDesignElements(siblings, siblings.length);
  return [
    ...makeRoom(siblings, moved),
    {
      type: "create",
      id: DesignElementId.make(id),
      parentId: DesignElementId.make(holder),
      order: orders[0]!,
      elementType,
      props,
    },
  ];
}

const PLACE_SETTINGS = ["x", "y", "width", "height", "rotation"] as const;

/**
 * Puts an element at a place on the page, held by `holder`. Nothing when it is there already.
 * `index` is its place among the others there, from back to front: a new holder has it in front.
 */
export function placeAt(
  tree: DesignTree,
  id: string,
  place: DesignPlace,
  holder: string,
  more: DesignProps = {},
  index?: number,
): Operations {
  const node = tree.nodes.get(id);
  if (node === undefined || (holder !== tree.page && !tree.nodes.has(holder))) return [];
  const { element } = node;
  const box = boxAt(spaceOf(tree, holder), place);
  // Compared as it would be written now, so rounding alone changes nothing.
  const before = boxAt(spaceOf(tree, element.parentId), placeOf(tree, node));
  const changed = PLACE_SETTINGS.filter((setting) => box[setting] !== before[setting]);
  const props = {
    ...Object.fromEntries(changed.map((setting) => [setting, box[setting]])),
    ...more,
  };
  const update = Object.keys(props).length === 0 ? [] : [updateOf(element, props)];
  if (element.parentId === holder && index === undefined) return update;
  const siblings = heldBy(tree, holder).filter((sibling) => sibling.id !== id);
  const { orders, moved } = placeDesignElements(siblings, index ?? siblings.length);
  return [
    ...makeRoom(siblings, moved),
    moveOf(element, orders[0]!, DesignElementId.make(holder)),
    ...update,
  ];
}

const solid = (color: string): DesignProps => ({ base: { order: "a0", kind: "solid", color } });
export const FRAME_FILLS = solid("#ffffff");
const SHAPE_FILLS = solid("#d4d4d4");
/** Read on white paper. The page itself is light or dark, so what is put right on it is between. */
const inkOn = (tree: DesignTree, holder: string) => (holder === tree.page ? "#808080" : "#171717");

/** The sides of what a click draws, without a drag. */
const CLICKED_SIDE = 100;

const looksOf = (tool: Exclude<DesignShapeTool, "line" | "arrow">): DesignProps => ({
  fills: SHAPE_FILLS,
  ...(tool === "polygon" && { sides: 6 }),
  ...(tool === "star" && { points: 5, innerRadius: 0.4 }),
});

export interface DesignDrawing {
  readonly tool: Exclude<DesignDrawTool, "text">;
  readonly id: string;
  readonly from: DesignPoint;
  /** Null for a click, which draws a usual size. */
  readonly to: DesignPoint | null;
  /** Equal sides, or an angle in steps of 45 degrees. */
  readonly regular: boolean;
  readonly name?: string;
}

const atLeastOne = (rect: DesignRect): DesignRect => ({
  ...rect,
  width: Math.max(1, rect.width),
  height: Math.max(1, rect.height),
});
/** The box dragged on the page from one point to another, in the space that takes it. */
const drawnIn = (
  space: DesignSpace,
  from: DesignPoint,
  to: DesignPoint | null,
  regular: boolean,
): DesignRect => {
  const start = intoSpace(space, from);
  return to === null
    ? { x: Math.round(start.x), y: Math.round(start.y), width: CLICKED_SIDE, height: CLICKED_SIDE }
    : atLeastOne(drawnRect(start, intoSpace(space, to), regular));
};

export function draw(tree: DesignTree, holder: string, drawing: DesignDrawing): Operations {
  const { tool, id, from, to, regular, name } = drawing;
  const space = spaceOf(tree, holder);
  if (tool !== "line" && tool !== "arrow") {
    const rect = drawnIn(space, from, to, regular);
    return createIn(
      tree,
      holder,
      id,
      tool,
      tool === "frame"
        ? { ...(name !== undefined && { name }), ...rect, fills: FRAME_FILLS }
        : { ...rect, ...looksOf(tool) },
    );
  }
  const start = { x: Math.round(from.x), y: Math.round(from.y) };
  const end = to === null ? { ...start, x: start.x + CLICKED_SIDE } : lineEndAt(start, to, regular);
  const { rotation, ...rect } = boxAt(space, linePlace(start, end));
  return createIn(tree, holder, id, "line", {
    ...rect,
    width: Math.max(1, rect.width),
    ...(rotation !== 0 && { rotation }),
    strokes: { base: { order: "a0", color: inkOn(tree, holder), width: 2 } },
    ...(tool === "arrow" && { end: "arrow" }),
  });
}

/** The settings of a text that is still to be typed: on one line, or in the box that was dragged. */
export function newText(
  tree: DesignTree,
  holder: string,
  from: DesignPoint,
  to: DesignPoint | null,
): DesignProps {
  const { x, y, width } = drawnIn(spaceOf(tree, holder), from, to, false);
  return {
    x,
    y,
    ...(to === null ? { grow: "width" } : { width, grow: "height" }),
    fills: solid(inkOn(tree, holder)),
  };
}
/** The settings of a new text once it is typed. */
export const typedText = (props: DesignProps, text: string): DesignProps => {
  const written = { ...props, runs: newRuns(text) };
  return { ...written, ...sizeOf(written) };
};
const sizeOf = (props: DesignProps): DesignSize =>
  measuredText(props, typeof props.width === "number" ? props.width : null);

/**
 * What typing `text` into a text does, from what it said when it was `opened`. One that grows stays
 * where its first line starts.
 */
export function retype(
  tree: DesignTree,
  id: string,
  opened: DesignProps,
  text: string,
): Operations {
  const node = tree.nodes.get(id);
  if (node === undefined) return [];
  const { props, parentId } = node.element;
  const runs = editedRuns(props, mergedText(textOf(opened), textOf(props), text));
  if (Object.keys(runs).length === 0) return [];
  const { grow } = props;
  const place = placeOf(tree, node);
  const written = Result.getOrElse(patchDesignProps("text", props, { runs }), () => props);
  const { width, height } =
    grow === "width" || grow === "height"
      ? measuredText(written, grow === "width" ? null : place.width)
      : place;
  return placeAt(tree, id, sizedPlace(place, width, height, { x: 1, y: 1 }), parentId!, { runs });
}

/** A path says its points in units, so another size writes them again. */
const scaledPath = (data: string, across: number, down: number) => {
  let isAcross = false;
  return data.replace(/-?(?:\d+\.?\d*|\.\d+)/g, (written, at: number) => {
    isAcross = !isAcross;
    const value = Math.round(Number(written) * (isAcross ? across : down) * 1000) / 1000;
    // Two numbers may stand with nothing but a sign between them.
    return at > 0 && /[\d.]/.test(data.charAt(at - 1)) ? ` ${value}` : String(value);
  });
};

/** An element at a new size, with what follows from it. `grow` is what a text then grows by. */
function placeSized(
  tree: DesignTree,
  id: string,
  { from, to, grow }: { from: DesignPlace; to: DesignPlace; grow: "height" | "none" },
): Operations {
  const element = tree.nodes.get(id)?.element;
  if (element === undefined) return [];
  const { type, props, parentId } = element;
  const isResized = to.width !== from.width || to.height !== from.height;
  return placeAt(tree, id, to, parentId!, {
    ...(type === "text" && isResized && props.grow !== grow && { grow }),
    ...(type === "path" &&
      isResized &&
      typeof props.data === "string" &&
      from.width > 0 &&
      from.height > 0 && {
        data: scaledPath(props.data, to.width / from.width, to.height / from.height),
      }),
  });
}

/** The height a text takes in a width. */
const heightIn = (props: DesignProps, width: number) =>
  measuredText({ ...props, grow: "height" }, width).height;

/** An element dragged by a handle. A text held by its side takes the height it then needs. */
export function resize(
  tree: DesignTree,
  id: string,
  handle: DesignHandle,
  by: DesignPoint,
  keepsShape: boolean,
): Operations {
  const node = tree.nodes.get(id);
  if (node === undefined) return [];
  const { type, props } = node.element;
  const place = placeOf(tree, node);
  const heightFor = (width: number) => heightIn(props, width);
  const to = resizedPlace(place, handle, by, keepsShape, type === "text" ? heightFor : undefined);
  const grow = handle.y === 0 && !keepsShape ? "height" : "none";
  return placeSized(tree, id, { from: place, to, grow });
}

/** A width or a height that was typed. The top left corner stays where it is. */
export function sizeTo(
  tree: DesignTree,
  node: DesignNode,
  side: "width" | "height",
  length: number,
): Operations {
  const { element } = node;
  const from = placeOf(tree, node);
  const isWidth = side === "width";
  const width = isWidth ? length : from.width;
  const height = !isWidth
    ? length
    : element.type === "text"
      ? heightIn(element.props, length)
      : from.height;
  const to = sizedPlace(from, width, height, { x: 1, y: 1 });
  return placeSized(tree, element.id, { from, to, grow: isWidth ? "height" : "none" });
}

/** Puts the top left corner of an element, or the start of a line, at a typed `x` or `y`. */
export function cornerTo({ element, box }: DesignNode, axis: "x" | "y", value: number): Operations {
  const moved = rounded(box[axis] + value - cornerIn(box)[axis], 3);
  return [updateOf(element, { [axis]: moved })];
}
