/**
 * Where elements are when a frame lays them out, for a bot that turns a frame into one that does,
 * or back. The server cannot measure a text: it takes the size the screen saved, or estimates it.
 */
import { DesignElementId, type DesignElement, type DesignOperation } from "@yunoo/contracts";
import { patchDesignProps } from "@yunoo/shared/designElement";
import {
  autoLayoutOf,
  type DesignLayoutRect,
  type DesignLayoutSize,
  isLaidOutWithin,
  layOutDesign,
  readingOrder,
  sizingOf,
} from "@yunoo/shared/designLayout";
import { placeDesignElements } from "@yunoo/shared/designOrder";
import * as Result from "effect/Result";

import { isObject } from "./botSettings.ts";
import { boxOf, designTree, type DesignTree, textOf } from "./designTree.ts";

/** Of a usual font, as a share of its size. */
const CHARACTER_WIDTH = 0.53;
/** Under it, an element is said to stay where it is. */
const STILL = 0.5;

const numberOr = (value: DesignElement["props"][string] | undefined, other: number) =>
  typeof value === "number" ? value : other;
const isShown = ({ props }: DesignElement) => props.hidden !== true;
const isPutWhole = ({ type, props }: DesignElement) =>
  type === "group" || numberOr(props.rotation, 0) !== 0;

const estimated = ({ props }: DesignElement, width: number | null): DesignLayoutSize => {
  const size = numberOr(props.fontSize, 16);
  const character = size * CHARACTER_WIDTH;
  const lines = textOf(props).split("\n");
  let count = 0;
  for (const line of lines) {
    count++;
    if (width === null) continue;
    let used = 0;
    for (const word of line.split(" ")) {
      const long = word.length * character;
      if (used > 0 && used + character + long > width) {
        count++;
        used = long;
      } else used += (used > 0 ? character : 0) + long;
      // A word longer than a line is cut.
      if (used > width && width > 0) {
        count += Math.ceil(used / width) - 1;
        used %= width;
      }
    }
  }
  return {
    width: Math.ceil(width ?? Math.max(...lines.map((line) => line.length)) * character),
    height: Math.ceil(count * size * numberOr(props.lineHeight, 1.2)),
  };
};

/** Around all of `rects`. */
const around = (rects: ReadonlyArray<DesignLayoutRect>): DesignLayoutRect => {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y,
  };
};

const placesOf = (tree: DesignTree) => {
  /** Texts whose size nobody saved. */
  const guessed = new Set<string>();
  const measure = (element: DesignElement, width: number | null): DesignLayoutSize => {
    const saved = boxOf(element);
    const isSaved =
      width === null
        ? element.props.grow === "width"
        : saved.width !== undefined && Math.abs(saved.width - width) < 1;
    if (isSaved && saved.width !== undefined && saved.height !== undefined) {
      return { width: width ?? saved.width, height: saved.height };
    }
    guessed.add(element.id);
    return estimated(element, width);
  };
  const layOut = (root: DesignElement) =>
    layOutDesign(root, { childrenOf: tree.childrenOf, roomOf: upright, measure });

  /** The upright box around an element where its settings put it, in what holds it. */
  function upright(element: DesignElement): DesignLayoutRect {
    const { x, y, width = 0, height = 0 } = boxOf(element);
    const { type, props } = element;
    const held = type === "group" ? tree.childrenOf(element.id).map(upright) : [];
    const size =
      type === "line"
        ? { width, height: 0 }
        : type === "text" && (saysNoSize(element) || width === 0)
          ? measure(element, props.grow === "width" || width === 0 ? null : width)
          : (autoLayoutOf(element) !== null && layOut(element).get(element.id)) || {
              width,
              height,
            };
    const inside = held.length > 0 ? around(held) : { x: 0, y: 0, ...size };
    const angle = (numberOr(props.rotation, 0) * Math.PI) / 180;
    if (angle === 0) return { ...inside, x: x + inside.x, y: y + inside.y };
    const own = type === "group" && size.width === 0 ? around([inside, NOTHING]) : size;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const middle = { x: own.width / 2, y: own.height / 2 };
    const corners = [inside.x, inside.x + inside.width].flatMap((across) =>
      [inside.y, inside.y + inside.height].map((down) => {
        const [dx, dy] = [across - middle.x, down - middle.y];
        const spot = {
          x: x + middle.x + dx * cos - dy * sin,
          y: y + middle.y + dx * sin + dy * cos,
        };
        return { ...spot, width: 0, height: 0 };
      }),
    );
    return around(corners);
  }

  /** What `frame` lays out and its own size, which another frame around it may give. */
  const within = (frame: DesignElement) => {
    let root = frame;
    while (isLaidOutWithin(root) && isShown(root)) {
      const parent = root.parentId === null ? undefined : tree.get(root.parentId);
      if (parent === undefined || autoLayoutOf(parent) === null) break;
      root = parent;
    }
    return layOut(root);
  };
  return { guessed, upright, within };
};
const NOTHING = { x: 0, y: 0, width: 0, height: 0 };
const saysNoSize = ({ props }: DesignElement) =>
  props.height === undefined && props.grow !== "none";

export interface LayoutChange {
  /** What else changes, in the same batch as the frame. */
  readonly operations: ReadonlyArray<DesignOperation>;
  /** For the frame itself, under what the bot sets. */
  readonly props: DesignElement["props"];
  /** Elements the user locked, which would no longer be where they are. */
  readonly moved: ReadonlyArray<string>;
  /** Texts whose size is estimated, and places with it. */
  readonly guessed: number;
}
const updateOf = (
  { id, version }: DesignElement,
  props: DesignElement["props"],
): DesignOperation => ({ type: "update", id, expectedVersion: version, props });

/**
 * What a frame needs beside the settings a bot gives it, when these make it lay out what it holds,
 * or stop. What it lays out is put in the order it is read; what it leaves stays where it was.
 * Undefined when they do neither.
 */
export function layoutChange(
  tree: DesignTree,
  elements: ReadonlyArray<DesignElement>,
  frame: DesignElement,
  patch: DesignElement["props"],
): LayoutChange | undefined {
  const next = patchDesignProps(frame.type, frame.props, patch);
  if (Result.isFailure(next)) return undefined;
  const was = autoLayoutOf(frame);
  const becomes = { ...frame, props: next.success };
  const layout = autoLayoutOf(becomes);
  if ((was === null) === (layout === null)) return undefined;
  const all = tree.childrenOf(frame.id);
  const children = all.filter(isShown);
  const isLocked = ({ props }: DesignElement) => props.locked === true;
  const now = placesOf(tree);

  if (layout !== null) {
    const rects = new Map(children.map((child) => [String(child.id), now.upright(child)]));
    const read = readingOrder(
      children.map(({ id }) => ({ id, rect: rects.get(id)! })),
      layout.direction,
    );
    const order = [...read, ...all.filter((child) => !isShown(child)).map(({ id }) => id)];
    const isOrdered = order.every((id, index) => id === all[index]!.id);
    const keys = isOrdered ? [] : placeDesignElements([], 0, order.length).orders;
    const orderOf = new Map(order.map((id, index) => [id, keys[index]]));
    const ordered = elements.map((element) => {
      if (element.id === frame.id) return becomes;
      return { ...element, order: orderOf.get(element.id) ?? element.order };
    });
    const { get, within } = { ...designTree(ordered), ...placesOf(designTree(ordered)) };
    const places = within(get(frame.id)!);
    const moved = children.filter((child) => {
      const [from, to] = [rects.get(child.id)!, places.get(child.id)];
      return isLocked(child) && (to === undefined || !isSameRect(from, to));
    });
    return {
      operations: isOrdered
        ? []
        : order.map((id, index) => ({
            type: "move",
            id: DesignElementId.make(id),
            expectedVersion: tree.get(id)!.version,
            parentId: frame.id,
            order: keys[index]!,
          })),
      props: {},
      moved: moved.map(({ id }) => id),
      guessed: 0,
    };
  }

  const places = now.within(frame);
  const operations: Array<DesignOperation> = [];
  const moved: Array<string> = [];
  for (const child of children) {
    const props = freedProps(child, places.get(child.id)!, now.upright);
    if (Object.keys(props).length === 0) continue;
    if (isLocked(child)) moved.push(child.id);
    else operations.push(updateOf(child, props));
  }
  const holder = frame.parentId === null ? undefined : tree.get(frame.parentId);
  const sizing = sizingOf(frame, isShown(frame) ? autoLayoutOf(holder) : null);
  const size = places.get(frame.id)!;
  return {
    operations,
    props: {
      ...(sizing.horizontal === "hug" && { width: size.width }),
      ...(sizing.vertical === "hug" && { height: size.height }),
    },
    moved,
    guessed: now.guessed.size,
  };
}

const isSameRect = (one: DesignLayoutRect, other: DesignLayoutRect) =>
  (["x", "y", "width", "height"] as const).every(
    (side) => Math.abs(one[side] - other[side]) < STILL,
  );

/** What an element says once no frame lays it out, to stay at `place`. */
const freedProps = (
  child: DesignElement,
  place: DesignLayoutRect,
  upright: (element: DesignElement) => DesignLayoutRect,
): DesignElement["props"] => {
  const { x, y, width, height } = boxOf(child);
  const { sizing } = child.props;
  const rounded = (value: number) => Math.round(value * 1000) / 1000 + 0;
  // What is turned and a group keep their size, and go where the box around them is.
  const from = isPutWhole(child) ? upright(child) : { x, y };
  const to = { x: rounded(x + place.x - from.x), y: rounded(y + place.y - from.y) };
  const fills = isObject(sizing)
    ? Object.keys(sizing).filter((side) => sizing[side] === "fill")
    : [];
  return {
    ...(to.x !== x && { x: to.x }),
    ...(to.y !== y && { y: to.y }),
    ...(!isPutWhole(child) && {
      ...(place.width !== width && { width: place.width }),
      ...(place.height !== height && child.type !== "line" && { height: place.height }),
    }),
    ...(fills.length > 0 && { sizing: Object.fromEntries(fills.map((side) => [side, null])) }),
  };
};

/**
 * What an element taken out of a frame that laid it out needs to keep the size it had there.
 * Its place is for the bot to say.
 */
export function sizeOutside(tree: DesignTree, element: DesignElement): DesignElement["props"] {
  const holder = element.parentId === null ? undefined : tree.get(element.parentId);
  if (holder === undefined || autoLayoutOf(holder) === null || !isShown(element)) return {};
  const now = placesOf(tree);
  const place = now.within(holder).get(element.id);
  if (place === undefined) return {};
  const { x: _x, y: _y, ...size } = freedProps(element, place, now.upright);
  return size;
}
