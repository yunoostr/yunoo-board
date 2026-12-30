/**
 * Where elements are when a frame lays them out, for a bot that turns a frame into one that does,
 * or back. The server cannot measure a text: it takes the size the screen saved, or estimates it.
 */
import { DesignElementId, type DesignElement, type DesignOperation } from "@yunoo/contracts";
import {
  type DesignArrowBox,
  type DesignSpot,
  isInDesignFlow,
  isRoutedLine,
  lineTarget,
  routeLine,
  turned,
} from "@yunoo/shared/designArrows";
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
const isShown = isInDesignFlow;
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

/** The space inside an element: how far it is turned on the page, and where its 0,0 is there. */
interface Space extends DesignSpot {
  readonly angle: number;
}
const PAGE_SPACE: Space = { x: 0, y: 0, angle: 0 };
const outOf = ({ x, y, angle }: Space, spot: DesignSpot): DesignSpot => {
  const at = turned(spot, angle);
  return { x: x + at.x, y: y + at.y };
};
const into = ({ x, y, angle }: Space, spot: DesignSpot) =>
  turned({ x: spot.x - x, y: spot.y - y }, -angle);
/** Inside what is at `place` in `space`, and turned there around the middle of its size. */
const turnedSpace = (
  space: Space,
  place: DesignSpot,
  size: DesignLayoutSize,
  angle: number,
): Space => {
  const middle = { x: size.width / 2, y: size.height / 2 };
  const back = turned(middle, angle);
  const corner = { x: place.x + middle.x - back.x, y: place.y + middle.y - back.y };
  return { ...outOf(space, corner), angle: space.angle + angle };
};

/** The settings that put a line somewhere. */
interface LinePlace extends DesignSpot {
  readonly width: number;
  readonly rotation: number | null;
}
const rounded = (value: number) => Math.round(value * 1000) / 1000 + 0;

export const placesOf = (tree: DesignTree, estimate = estimatedSize) => {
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
  const laidOut = new Map<string, ReadonlyMap<string, DesignLayoutRect>>();
  const spaces = new Map<string, { inside: DesignLayoutRect; space: Space }>();
  /** The upright box around an element where its settings put it, in what holds it. */
  function upright(element: DesignElement): DesignLayoutRect {
    const rect = known.get(element.id) ?? uprightOf(element);
    known.set(element.id, rect);
    return rect;
  }
  /** Its own size, which it turns around the middle of, and the rectangle it covers in that. */
  function sizesOf(element: DesignElement) {
    const { width = 0, height = 0 } = boxOf(element);
    const { type, props } = element;
    const children = isDesignGroup(type) ? tree.childrenOf(element.id) : [];
    const others = children.filter((child) => !isRoutedLine(child));
    const held = (others.length === 0 ? children : others).map(upright);
    const size =
      type === "line"
        ? { width, height: 0 }
        : type === "text" && (saysNoSize(element) || width === 0)
          ? measure(element, props.grow === "width" || width === 0 ? null : width)
          : (autoLayoutOf(element) !== null && layOut(element).get(element.id)) || {
              width,
              height,
            };
    const all = held.length > 0 ? around(held) : { x: 0, y: 0, ...size };
    const own = isDesignGroup(type) && size.width === 0 ? around([all, NOTHING]) : size;
    // All that a mask shows is inside its shape.
    const shape = type === "mask" ? maskShapeOf(children) : undefined;
    const inside = shape === undefined || !isShown(shape) ? all : upright(shape);
    return { inside, own };
  }
  function uprightOf(element: DesignElement): DesignLayoutRect {
    const { x, y } = boxOf(element);
    const { inside, own } = sizesOf(element);
    const angle = numberOr(element.props.rotation, 0);
    if (angle === 0) return { ...inside, x: x + inside.x, y: y + inside.y };
    const space = turnedSpace(PAGE_SPACE, { x, y }, own, angle);
    const corners = [inside.x, inside.x + inside.width].flatMap((across) =>
      [inside.y, inside.y + inside.height].map((down) => ({
        ...outOf(space, { x: across, y: down }),
        width: 0,
        height: 0,
      })),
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
    const places = laidOut.get(root.id) ?? layOut(root);
    laidOut.set(root.id, places);
    return places;
  };

  /** What an element covers in its own space, and that space on the page. */
  const onPage = (element: DesignElement): { inside: DesignLayoutRect; space: Space } => {
    const before = spaces.get(element.id);
    if (before !== undefined) return before;
    const parent = element.parentId === null ? undefined : tree.get(element.parentId);
    const around = parent === undefined ? PAGE_SPACE : onPage(parent).space;
    const given =
      parent !== undefined && isShown(element) && autoLayoutOf(parent) !== null
        ? within(parent).get(element.id)
        : undefined;
    const { x, y } = boxOf(element);
    const { inside, own } = sizesOf(element);
    const from = given === undefined ? NOTHING : upright(element);
    const to = given ?? NOTHING;
    const place = { x: x + to.x - from.x, y: y + to.y - from.y };
    const isResized = given !== undefined && !isPutWhole(element);
    const now = {
      inside: isResized ? { ...NOTHING, width: given.width, height: given.height } : inside,
      space:
        element.type === "page"
          ? PAGE_SPACE
          : turnedSpace(around, place, own, numberOr(element.props.rotation, 0)),
    };
    spaces.set(element.id, now);
    return now;
  };

  /** Where a line goes that is curved or hangs on others, as its own settings would say it. */
  const lineAt = (line: DesignElement): LinePlace => {
    const parent = line.parentId === null ? undefined : tree.get(line.parentId);
    const space = parent === undefined ? PAGE_SPACE : onPage(parent).space;
    const own = onPage(line).space;
    const endAt = (end: "from" | "to", free: DesignSpot): DesignArrowBox | DesignSpot => {
      const target = lineTarget(tree.get, line, end);
      if (target === null) return outOf(own, free);
      const { inside, space: its } = onPage(target);
      const { x, y, width, height } = inside;
      return {
        middle: outOf(its, { x: x + width / 2, y: y + height / 2 }),
        angle: its.angle,
        width,
        height,
        isRound: target.type === "ellipse",
      };
    };
    const { props } = line;
    const { start, end } = routeLine(
      endAt("from", { x: 0, y: 0 }),
      endAt("to", { x: boxOf(line).width ?? 0, y: 0 }),
      props.curved === true,
      { start: props.start === "arrow", end: props.end === "arrow" },
    );
    const [first, last] = [into(space, start), into(space, end)];
    const width = Math.hypot(last.x - first.x, last.y - first.y);
    const angle = (Math.atan2(last.y - first.y, last.x - first.x) * 180) / Math.PI;
    return {
      x: rounded((first.x + last.x - width) / 2),
      y: rounded((first.y + last.y) / 2),
      width: rounded(width),
      rotation: rounded(angle) === 0 ? null : rounded(angle),
    };
  };
  return { guessed, upright, within, lineAt };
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
