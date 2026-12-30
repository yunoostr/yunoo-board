/**
 * Where elements are when a frame lays them out, for a bot that turns a frame into one that does,
 * or back. The server cannot measure a text: it takes the size the screen saved, or estimates it.
 */
import { DesignElementId, type DesignElement, type DesignOperation } from "@yunoo/contracts";
import { isDesignGroup, patchDesignProps } from "@yunoo/shared/designElement";
import {
  autoLayoutOf,
  type DesignAutoLayout,
  type DesignLayoutRect,
  type DesignLayoutSize,
  isLaidOutWithin,
  layOutDesign,
  naturalSides,
  readingOrder,
  sizingOf,
  stretchedSides,
  unstretched,
} from "@yunoo/shared/designLayout";
import { maskShapeOf } from "@yunoo/shared/designMask";
import { placeDesignElements } from "@yunoo/shared/designOrder";
import * as Result from "effect/Result";

import { isObject } from "./json.ts";
import { boxOf, designTree, type DesignTree } from "./designTree.ts";
import { estimatedSize, freedText, savedSize } from "./textSizes.ts";

/** Under it, an element is said to stay where it is. */
const STILL = 0.5;

const numberOr = (value: DesignElement["props"][string] | undefined, other: number) =>
  typeof value === "number" ? value : other;
const isShown = ({ props }: DesignElement) => props.hidden !== true;
const isPutWhole = ({ type, props }: DesignElement) =>
  isDesignGroup(type) || numberOr(props.rotation, 0) !== 0;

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

const placesOf = (tree: DesignTree, estimate = estimatedSize) => {
  /** Texts whose size nobody saved. */
  const guessed = new Set<string>();
  const measure = (element: DesignElement, width: number | null): DesignLayoutSize => {
    const saved = savedSize(element, width);
    if (saved !== undefined) return saved;
    guessed.add(element.id);
    return estimate(element, width);
  };
  const layOut = (root: DesignElement) =>
    layOutDesign(root, { childrenOf: tree.childrenOf, roomOf: upright, measure });

  /** Worked out once: a frame asks for what it holds several times, and so does each around it. */
  const known = new Map<string, DesignLayoutRect>();
  /** The upright box around an element where its settings put it, in what holds it. */
  function upright(element: DesignElement): DesignLayoutRect {
    const rect = known.get(element.id) ?? uprightOf(element);
    known.set(element.id, rect);
    return rect;
  }
  function uprightOf(element: DesignElement): DesignLayoutRect {
    const { x, y, width = 0, height = 0 } = boxOf(element);
    const { type, props } = element;
    const children = isDesignGroup(type) ? tree.childrenOf(element.id) : [];
    // All that a mask shows is inside its shape.
    const shape = type === "mask" ? maskShapeOf(children) : undefined;
    const held = (shape === undefined ? children : [shape]).map(upright);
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
    const own = isDesignGroup(type) && size.width === 0 ? around([inside, NOTHING]) : size;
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

/** What `frame` lays out, with the elements whose height an estimate has a part in. */
const freedPlaces = (tree: DesignTree, frame: DesignElement) => {
  const now = placesOf(tree);
  const places = now.within(frame);
  // The same without any height for these texts: what does not change owes them nothing.
  const flat = placesOf(tree, (text, width) => ({ ...estimatedSize(text, width), height: 0 }));
  const others = now.guessed.size === 0 ? places : flat.within(frame);
  const isTallKnown = (id: string) =>
    Math.abs(places.get(id)!.height - others.get(id)!.height) < STILL;
  return { ...now, places, isTallKnown };
};
const NOTHING = { x: 0, y: 0, width: 0, height: 0 };
const saysNoSize = ({ props }: DesignElement) =>
  props.height === undefined && props.grow !== "none";

export interface LayoutChange {
  /** Or ended. */
  readonly isGiven: boolean;
  /** What else changes, in the same batch as the frame. */
  readonly operations: ReadonlyArray<DesignOperation>;
  /** For the frame itself, under what the bot sets. */
  readonly props: DesignElement["props"];
  /** Elements the user locked, which would no longer be where they are. */
  readonly moved: ReadonlyArray<string>;
  /** Texts whose size is estimated, and with it places, or the order they are read in. */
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

  if (layout !== null) {
    const now = placesOf(tree);
    const rects = new Map(children.map((child) => [String(child.id), now.upright(child)]));
    const guessed = now.guessed.size;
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
      isGiven: true,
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
      guessed,
    };
  }

  const { places, isTallKnown, upright, guessed } = freedPlaces(tree, frame);
  const operations: Array<DesignOperation> = [];
  const moved: Array<string> = [];
  for (const child of children) {
    const props = freedProps(child, was!, places.get(child.id)!, upright, isTallKnown(child.id));
    if (Object.keys(props).length === 0) continue;
    if (isLocked(child)) moved.push(child.id);
    else operations.push(updateOf(child, props));
  }
  const holder = frame.parentId === null ? undefined : tree.get(frame.parentId);
  const sizing = sizingOf(frame, isShown(frame) ? autoLayoutOf(holder) : null);
  const size = places.get(frame.id)!;
  return {
    isGiven: false,
    operations,
    props: {
      ...(sizing.horizontal === "hug" && { width: size.width }),
      ...(sizing.vertical === "hug" && { height: size.height }),
    },
    moved,
    guessed: guessed.size,
  };
}

const isSameRect = (one: DesignLayoutRect, other: DesignLayoutRect) =>
  (["x", "y", "width", "height"] as const).every(
    (side) => Math.abs(one[side] - other[side]) < STILL,
  );

/** What an element says once the frame of `layout` lets it go, to stay at `place`. */
const freedProps = (
  child: DesignElement,
  layout: DesignAutoLayout,
  place: DesignLayoutRect,
  upright: (element: DesignElement) => DesignLayoutRect,
  isTallKnown: boolean,
): DesignElement["props"] => {
  const { x, y } = boxOf(child);
  const { sizing } = child.props;
  const rounded = (value: number) => Math.round(value * 1000) / 1000 + 0;
  // What is turned and a group keep their size, and go where the box around them is.
  const from = isPutWhole(child) ? upright(child) : { x, y };
  const to = { x: rounded(x + place.x - from.x), y: rounded(y + place.y - from.y) };
  const fills = isObject(sizing)
    ? Object.keys(sizing).filter((side) => sizing[side] === "fill")
    : [];
  const { sizing: stretched } = unstretched(child, stretchedSides(child, layout));
  const unsaid = { ...Object.fromEntries(fills.map((side) => [side, null])), ...stretched };
  // One that lays out what it holds goes on following it, and the screen knows how large that is.
  const natural = autoLayoutOf(child) === null ? [] : naturalSides(child, layout);
  const size: DesignElement["props"] =
    child.type === "text"
      ? freedText(child, layout, place, isTallKnown)
      : {
          ...(!natural.includes("horizontal") && { width: place.width }),
          ...(!natural.includes("vertical") && child.type !== "line" && { height: place.height }),
        };
  return {
    ...(to.x !== x && { x: to.x }),
    ...(to.y !== y && { y: to.y }),
    ...(!isPutWhole(child) &&
      Object.fromEntries(
        Object.entries(size).filter(([name, value]) => value !== (child.props[name] ?? null)),
      )),
    ...(Object.keys(unsaid).length > 0 && { sizing: unsaid }),
  };
};

/**
 * What an element taken out of a frame that laid it out needs to keep the size it had there.
 * Its place is for the bot to say.
 */
export function sizeOutside(tree: DesignTree, element: DesignElement): DesignElement["props"] {
  const holder = element.parentId === null ? undefined : tree.get(element.parentId);
  const layout = autoLayoutOf(holder);
  if (holder === undefined || layout === null || !isShown(element)) return {};
  const { places, isTallKnown, upright } = freedPlaces(tree, holder);
  const place = places.get(element.id);
  if (place === undefined) return {};
  const isKnown = isTallKnown(element.id);
  const { x: _x, y: _y, ...size } = freedProps(element, layout, place, upright, isKnown);
  return size;
}
