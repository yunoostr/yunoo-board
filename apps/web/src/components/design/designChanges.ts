/**
 * The operations of what a hand does on the canvas. A gesture shows them on the elements that are
 * there and sends them when it ends, so what is seen while dragging is what is saved.
 */
import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import {
  type DesignElement,
  DesignElementId,
  type DesignOperation,
  type DesignProps,
} from "@yunoo/contracts";
import { isAttachedLine, isInDesignFlow } from "@yunoo/shared/designArrows";
import { isDesignGroup, patchDesignProps } from "@yunoo/shared/designElement";
import { autoLayoutOf, stretchedSides, unstretched } from "@yunoo/shared/designLayout";
import { textStyleSettings } from "@yunoo/shared/designLibrary";
import { isDesignNote, NEW_DESIGN_NOTE } from "@yunoo/shared/designNotes";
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
  PAGE_SPACE,
  resizedPlace,
  rounded,
  sizedPlace,
  spaceInside,
} from "./designGeometry";
import { editedRuns, measuredText, mergedText, newRuns, textOf } from "./designText";
import {
  type DesignNode,
  type DesignTree,
  designTree,
  layoutAround,
  lineHolds,
  placeOf,
  spaceOf,
} from "./designTree";
import { type DesignPoint, type DesignRect, drawnRect, type DesignSize } from "./designView";

type Operations = ReadonlyArray<DesignOperation>;

export type DesignShapeTool = "rectangle" | "ellipse" | "line" | "arrow" | "polygon" | "star";
export type DesignDrawTool = DesignShapeTool | "frame" | "text" | "note";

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

/** What `holder` has, from back to front. */
export const heldBy = (tree: DesignTree, holder: string) =>
  (holder === tree.page ? tree.top : (tree.nodes.get(holder)?.children ?? [])).map(
    ({ element }) => element,
  );

export interface NewDesignElement {
  readonly id: string;
  readonly type: string;
  readonly props: DesignProps;
}

/**
 * New elements in `holder`, from back to front. `index` is their place among the others there; they
 * go in front of all without one.
 */
export function createAll(
  tree: DesignTree,
  holder: string,
  made: ReadonlyArray<NewDesignElement>,
  index?: number,
): Operations {
  const siblings = heldBy(tree, holder);
  const { orders, moved } = placeDesignElements(siblings, index ?? siblings.length, made.length);
  return [
    ...makeRoom(siblings, moved),
    ...made.map(({ id, type, props }, at): DesignOperation => ({
      type: "create",
      id: DesignElementId.make(id),
      parentId: DesignElementId.make(holder),
      order: orders[at]!,
      elementType: type,
      props,
    })),
  ];
}

/** A new element in front of all that `holder` has. */
export const createIn = (
  tree: DesignTree,
  holder: string,
  id: string,
  type: string,
  props: DesignProps,
): Operations => createAll(tree, holder, [{ id, type, props }]);

const PLACE_SETTINGS = ["x", "y", "width", "height", "rotation"] as const;
type PlaceSetting = (typeof PLACE_SETTINGS)[number];
const LENGTHS: ReadonlyArray<PlaceSetting> = ["width", "height"];

/** Where an element goes on the page, and what holds it there. */
export interface DesignPlaced {
  readonly id: string;
  readonly place: DesignPlace;
  readonly holder: string;
  /** Other settings that go with it. */
  readonly more?: DesignProps;
}

/**
 * Puts elements at places on the page. Nothing for one that is there already. They are given from
 * back to front, and those that come into a holder go in front of what it has, or at `index` among
 * the others there.
 */
export function placeAll(
  tree: DesignTree,
  placed: ReadonlyArray<DesignPlaced>,
  index?: number,
): Operations {
  const updates: Array<DesignOperation> = [];
  const coming = new Map<string, Array<DesignElement>>();
  for (const { id, place, holder, more = {} } of placed) {
    const node = tree.nodes.get(id);
    if (node === undefined || (holder !== tree.page && !tree.nodes.has(holder))) continue;
    const { element } = node;
    const { from, to } = lineHolds(tree, element);
    // Both ends say where a line is. One that is free goes along, and its place is then all new.
    const isAttached = isAttachedLine(element);
    const isHeld = from !== null && to !== null && !("from" in more) && !("to" in more);
    const box = boxAt(spaceOf(tree, holder), place);
    // Compared as it would be written now, so rounding alone changes nothing.
    const before = boxAt(spaceOf(tree, element.parentId), placeOf(tree, node));
    // The size of a text that grew is measured: the file may have another one, or none, which would
    // count once it grows in another way.
    const isFixed = (setting: PlaceSetting) =>
      "grow" in more && LENGTHS.includes(setting) && box[setting] !== element.props[setting];
    // A frame that lays out what it holds takes no place, and gave one that the file does not have.
    const isLaidOut =
      isInDesignFlow(element) && autoLayoutOf(tree.nodes.get(holder)?.element) !== null;
    const isLeaving = !isLaidOut && layoutAround(tree, element) !== null;
    const isUnsaid = (setting: PlaceSetting) =>
      isLeaving &&
      box[setting] !== (element.props[setting] ?? 0) &&
      !(isDesignGroup(element.type) && LENGTHS.includes(setting));
    const isMoved =
      element.parentId !== holder ||
      (!isHeld && PLACE_SETTINGS.some((setting) => box[setting] !== before[setting]));
    const changed = PLACE_SETTINGS.filter((setting) =>
      isAttached
        ? isMoved && box[setting] !== (element.props[setting] ?? 0)
        : !(isLaidOut && (setting === "x" || setting === "y")) &&
          (box[setting] !== before[setting] || isFixed(setting) || isUnsaid(setting)),
    );
    const stretched = isLeaving ? stretchedSides(element, layoutAround(tree, element)) : [];
    const props = {
      ...Object.fromEntries(changed.map((setting) => [setting, box[setting]])),
      ...unstretched(element, stretched),
      ...more,
    };
    if (Object.keys(props).length > 0) updates.push(updateOf(element, props));
    if (element.parentId === holder && index === undefined) continue;
    const others = coming.get(holder);
    if (others === undefined) coming.set(holder, [element]);
    else others.push(element);
  }
  const moves = [...coming].flatMap(([holder, elements]) => {
    const siblings = heldBy(tree, holder).filter((sibling) => !elements.includes(sibling));
    const at = Math.min(index ?? siblings.length, siblings.length);
    const { orders, moved } = placeDesignElements(siblings, at, elements.length);
    return [
      ...makeRoom(siblings, moved),
      ...elements.map((element, each) =>
        moveOf(element, orders[each]!, DesignElementId.make(holder)),
      ),
    ];
  });
  return [...moves, ...updates];
}

/** Puts one element at a place on the page, as `placeAll` does. */
export const placeAt = (
  tree: DesignTree,
  id: string,
  place: DesignPlace,
  holder: string,
  more: DesignProps = {},
  index?: number,
): Operations => placeAll(tree, [{ id, place, holder, more }], index);

/**
 * A group without a size of its own is as large as what it holds, and turns around its middle: with
 * something more or less in it, a turned one would take all the rest along. `holders` are those that
 * `operations` change something in.
 */
export function withGroupsStill(
  tree: DesignTree,
  operations: Operations,
  holders: ReadonlyArray<string>,
): Operations {
  const elements = new Map([...tree.nodes].map(([id, { element }]) => [id, element]));
  const all = [...operations];
  for (const start of holders) {
    for (let at: string | null = start; at !== null;) {
      const before = tree.nodes.get(at);
      if (before === undefined) break;
      const { element, box } = before;
      if (isDesignGroup(element.type) && box.rotation !== 0) {
        const now = designTree(withDesignOperations(elements, all), tree.page, tree.fonts);
        const after = now.nodes.get(at)?.box ?? box;
        const [was, is] = [spaceInside(PAGE_SPACE, box), spaceInside(PAGE_SPACE, after)];
        const x = rounded(after.x + was.x - is.x, 3);
        const y = rounded(after.y + was.y - is.y, 3);
        if (x !== rounded(after.x, 3) || y !== rounded(after.y, 3)) {
          all.push(updateOf(element, { x, y }));
        }
      }
      at = element.parentId;
    }
  }
  return all;
}

const solid = (color: string): DesignProps => ({ base: { order: "a0", kind: "solid", color } });
export const FRAME_FILLS = solid("#ffffff");
const SHAPE_FILLS = solid("#d4d4d4");
/** Read on white paper. The page itself is light or dark, so what is put right on it is between. */
export const inkOn = (tree: DesignTree, holder: string) =>
  holder === tree.page ? "#808080" : "#171717";

/** The sides of what a click draws, without a drag. */
const CLICKED_SIDE = 100;

const looksOf = (tool: Exclude<DesignShapeTool, "line" | "arrow">): DesignProps => ({
  fills: SHAPE_FILLS,
  ...(tool === "polygon" && { sides: 6 }),
  ...(tool === "star" && { points: 5, innerRadius: 0.4 }),
});

export interface DesignDrawing {
  readonly tool: Exclude<DesignDrawTool, "text" | "note">;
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
/** The same of a note, as wide as it is dragged. */
export function newNote(
  tree: DesignTree,
  holder: string,
  from: DesignPoint,
  to: DesignPoint | null,
): DesignProps {
  const { x, y, width } = drawnIn(spaceOf(tree, holder), from, to, false);
  return {
    ...NEW_DESIGN_NOTE,
    x,
    y,
    ...(to !== null && { width: Math.max(LEAST_NOTE, width) }),
    fills: solid("#171717"),
  };
}
/** Room for a word on each line. */
const LEAST_NOTE = 80;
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
  const { props } = node.element;
  const runs = editedRuns(props, mergedText(textOf(opened), textOf(props), text));
  return Object.keys(runs).length === 0 ? [] : rewrite(tree, node, { runs });
}

/** A text that says one thing otherwise than its style leaves it, and keeps the rest of its look. */
const withoutStyle = (props: DesignProps, patch: DesignProps): DesignProps => {
  const settings = textStyleSettings(props);
  const isLeaving =
    typeof props.textStyle === "string" &&
    !("textStyle" in patch) &&
    Object.keys(patch).some((key) => key in settings);
  return isLeaving ? { ...settings, ...patch, textStyle: null } : patch;
};

/** Other settings of a text, with the size it then takes. Its first line starts where it did. */
export function rewrite(tree: DesignTree, node: DesignNode, change: DesignProps): Operations {
  const { id, props, parentId } = node.element;
  const patch = withoutStyle(props, change);
  const place = placeOf(tree, node);
  const written = Result.getOrElse(patchDesignProps("text", props, patch), () => props);
  const { grow } = written;
  const { width, height } =
    grow === "width" || grow === "height"
      ? measuredText(written, grow === "width" ? null : place.width)
      : place;
  return placeAt(tree, id, sizedPlace(place, width, height, { x: 1, y: 1 }), parentId!, patch);
}

/** A path says its points in units, so another size writes them again. */
export const scaledPath = (data: string, across: number, down: number) => {
  let isAcross = false;
  return data.replace(/-?(?:\d+\.?\d*|\.\d+)/g, (written, at: number) => {
    isAcross = !isAcross;
    const value = Math.round(Number(written) * (isAcross ? across : down) * 1000) / 1000;
    // Two numbers may stand with nothing but a sign between them.
    return at > 0 && /[\d.]/.test(data.charAt(at - 1)) ? ` ${value}` : String(value);
  });
};

/** An element at a new size, with what follows from it. `grow` is what a text then grows by. */
export function placeSized(
  tree: DesignTree,
  id: string,
  { from, to, grow }: { from: DesignPlace; to: DesignPlace; grow: "height" | "none" },
  more: DesignProps = {},
): Operations {
  const element = tree.nodes.get(id)?.element;
  if (element === undefined) return [];
  const { type, props, parentId } = element;
  const isResized = to.width !== from.width || to.height !== from.height;
  const said = typeof props.sizing === "object" && props.sizing !== null ? props.sizing : {};
  /** A side that is given a length follows nothing else any more. */
  const freed = [
    ...("horizontal" in said && to.width !== from.width ? ["horizontal"] : []),
    ...("vertical" in said && to.height !== from.height ? ["vertical"] : []),
  ];
  return placeAt(tree, id, to, parentId!, {
    ...more,
    ...(freed.length > 0 && { sizing: Object.fromEntries(freed.map((side) => [side, null])) }),
    ...(type === "text" && isResized && props.grow !== grow && { grow }),
    ...(type === "path" &&
      isResized &&
      typeof props.data === "string" && {
        data: scaledPath(
          props.data,
          from.width > 0 ? to.width / from.width : 1,
          from.height > 0 ? to.height / from.height : 1,
        ),
      }),
  });
}

/** The height a text takes in a width. */
const heightIn = (props: DesignProps, width: number) =>
  measuredText({ ...props, grow: "height" }, width).height;

/** A path as flat as a line has nothing to draw taller: only its length is held. */
const sidesOf = ({ width, height }: DesignSize, { x, y }: DesignHandle): DesignHandle => ({
  x: width === 0 ? 0 : x,
  y: height === 0 ? 0 : y,
});

/** An element dragged by a handle. A text held by its side takes the height it then needs, a note always. */
export function resize(
  tree: DesignTree,
  id: string,
  handle: DesignHandle,
  by: DesignPoint,
  keepsShape: boolean,
  isExact?: { readonly x: boolean; readonly y: boolean },
): Operations {
  const node = tree.nodes.get(id);
  if (node === undefined) return [];
  const { type, props } = node.element;
  const place = placeOf(tree, node);
  const isNote = isDesignNote(node.element);
  const held = isNote
    ? { ...handle, y: 0 as const }
    : type === "path"
      ? sidesOf(place, handle)
      : handle;
  if (held.x === 0 && held.y === 0) return [];
  const heightFor = type === "text" ? (width: number) => heightIn(props, width) : undefined;
  const isInShape = keepsShape && !isNote;
  const to = resizedPlace(place, held, by, isInShape, heightFor, isExact);
  const grow = held.y === 0 && !isInShape ? "height" : "none";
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
  if (element.type === "path" && from[side] === 0) return [];
  if (isDesignNote(element) && !isWidth) return [];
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
