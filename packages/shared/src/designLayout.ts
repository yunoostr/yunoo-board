/**
 * How a frame lays out what it holds: the rules of CSS flexbox, for the few settings a frame has.
 * The screen and the server work places out here, so both know where an element is, and
 * `designLayoutCss` says the same to a browser. A test compares the two.
 *
 * Nothing worked out here is saved by itself: see `docs/internals/18_design.md`.
 */
import type { DesignElement, DesignProps } from "@yunoo/contracts";

import { isInDesignFlow } from "./designArrows.ts";

type Json = DesignProps[string];
type Length = "width" | "height";
type Element = Pick<DesignElement, "type" | "props">;

export interface DesignLayoutSize {
  readonly width: number;
  readonly height: number;
}
export interface DesignLayoutRect extends DesignLayoutSize {
  readonly x: number;
  readonly y: number;
}

/** What a frame says of how it lays out what it holds, with what it leaves out. */
export interface DesignAutoLayout {
  readonly direction: "row" | "column";
  /** Goes on with another line when one is full. For a row only. */
  readonly wrap: boolean;
  readonly gap: number;
  /** Between the lines of a row that wraps. */
  readonly crossGap: number;
  readonly padding: {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  };
  readonly align: "start" | "center" | "end" | "stretch";
  readonly justify: "start" | "center" | "end" | "space-between";
}

const isObject = (value: Json | undefined): value is DesignProps =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const numberOr = (value: Json | undefined, other: number) =>
  typeof value === "number" ? value : other;

/** Null for a frame whose elements are where they were put, and for anything else. */
export function autoLayoutOf(element: Element | undefined): DesignAutoLayout | null {
  const layout = element?.type === "frame" ? element.props.layout : undefined;
  if (!isObject(layout) || (layout.mode !== "row" && layout.mode !== "column")) return null;
  const { mode: direction, align, justify } = layout;
  const padding = isObject(layout.padding) ? layout.padding : {};
  const gap = numberOr(layout.gap, 0);
  return {
    direction,
    wrap: direction === "row" && layout.wrap === true,
    gap,
    crossGap: numberOr(layout.crossGap, gap),
    padding: {
      top: numberOr(padding.top, 0),
      right: numberOr(padding.right, 0),
      bottom: numberOr(padding.bottom, 0),
      left: numberOr(padding.left, 0),
    },
    align: align === "center" || align === "end" || align === "stretch" ? align : "start",
    justify:
      justify === "center" || justify === "end" || justify === "space-between" ? justify : "start",
  };
}

/** `fill` takes the room that is left in what holds it, `hug` that of what it holds. */
export type DesignSizing = "fixed" | "fill" | "hug";
export type DesignSide = "horizontal" | "vertical";
export type DesignSizings = Readonly<Record<DesignSide, DesignSizing>>;

const isTurned = ({ props }: Element) => numberOr(props.rotation, 0) !== 0;
/** What can take any size. A group, a free path and what is turned keep theirs. */
const STRETCHES: ReadonlyArray<string> = [
  "frame",
  "text",
  "rectangle",
  "ellipse",
  "polygon",
  "star",
  "image",
  "line",
];

/** Whether a frame that lays an element out can give it a side. A line of words is as wide as they are. */
export const canFill = (element: Element, side: DesignSide): boolean => {
  const { type, props } = element;
  if (isTurned(element) || !STRETCHES.includes(type)) return false;
  if (type === "text") return side === "vertical" || props.grow !== "width";
  return type !== "line" || side === "horizontal";
};

/** What an element's size follows. Only one that a frame lays out can fill it. */
export function sizingOf(element: Element, holder: DesignAutoLayout | null): DesignSizings {
  const { type, props } = element;
  const said = isObject(props.sizing) ? props.sizing : {};
  const isAuto = autoLayoutOf(element) !== null;
  const side = (name: DesignSide, length: Length): DesignSizing => {
    if (holder !== null && said[name] === "fill" && canFill(element, name)) return "fill";
    const grows =
      type === "text" &&
      (props.grow === "width" || (props.grow === "height" && length === "height"));
    const isSaid = said[name] === "hug" || props[length] === undefined;
    return grows || (isSaid && (isAuto || type === "text")) ? "hug" : "fixed";
  };
  return { horizontal: side("horizontal", "width"), vertical: side("vertical", "height") };
}

const WHOLE: DesignSizings = { horizontal: "fixed", vertical: "fixed" };
/** What its room in `holder` follows. A turned element is put whole, though it may follow its content. */
const roomSizing = (element: Element, holder: DesignAutoLayout | null): DesignSizings =>
  holder !== null && isTurned(element) ? WHOLE : sizingOf(element, holder);

/**
 * The sides of an element that its frame makes as long as itself, though they follow its content:
 * as CSS stretches what has no size of its own.
 */
export const stretchedSides = (
  element: Element,
  holder: DesignAutoLayout | null,
): ReadonlyArray<DesignSide> => {
  if (holder?.align !== "stretch") return [];
  const side = holder.direction === "row" ? "vertical" : "horizontal";
  const isOneLine =
    side === "horizontal" && element.type === "text" && element.props.grow === "width";
  return roomSizing(element, holder)[side] === "hug" && !isOneLine ? [side] : [];
};

/** The sides of an element that are as long as its content in `holder`, which gives them no length. */
export const naturalSides = (
  element: Element,
  holder: DesignAutoLayout | null,
): ReadonlyArray<DesignSide> => {
  const sizing = sizingOf(element, holder);
  const stretched = stretchedSides(element, holder);
  return (["horizontal", "vertical"] as const).filter(
    (side) => sizing[side] === "hug" && !stretched.includes(side),
  );
};

/**
 * What an element says anew to stay as long as `stretched` made it, once it leaves the frame. A side
 * that says it follows its content would go back to it, whatever length is written. A text only does
 * when its words are not at the top, since they would move: it then grows no more by itself.
 */
export const unstretched = (
  { type, props }: Element,
  stretched: ReadonlyArray<DesignSide>,
): { readonly sizing?: Readonly<Record<string, null>>; readonly grow?: "none" } => {
  const said = isObject(props.sizing) ? props.sizing : {};
  const sides = stretched.filter((side) => said[side] === "hug");
  const isLower = props.verticalAlign === "middle" || props.verticalAlign === "bottom";
  const isHeld = type === "text" && isLower && stretched.includes("vertical");
  return {
    ...(sides.length > 0 && { sizing: Object.fromEntries(sides.map((side) => [side, null])) }),
    ...(isHeld && { grow: "none" }),
  };
};

/** A frame is never smaller than its own padding. */
const leastOf = (element: Element, length: Length): number => {
  const padding = isTurned(element) ? undefined : autoLayoutOf(element)?.padding;
  if (padding === undefined) return 0;
  return length === "width" ? padding.left + padding.right : padding.top + padding.bottom;
};

const rounded = (value: number) => Math.round(value * 1000) / 1000 + 0;

export interface DesignLayoutSource<E extends DesignElement> {
  /** In their order, which is the one they are laid out in. */
  readonly childrenOf: (id: string) => ReadonlyArray<E>;
  /** The room of what has a size of its own: around all of it, when it is turned or a group. */
  readonly roomOf: (element: E) => DesignLayoutSize;
  /** A text on its own lines, or in a width. */
  readonly measure: (element: E, width: number | null) => DesignLayoutSize;
}

/** What a frame lays out itself, in one go with the frame that holds it. */
export const isLaidOutWithin = (element: Element) =>
  autoLayoutOf(element) !== null && !isTurned(element);

/**
 * The size of `root`, at its own id, and the place of all it lays out, each in what holds it. What
 * another frame in it lays out is there too, unless that one is turned or in a group: it is then
 * laid out by itself. A hidden element has no place, nor does a line that hangs on others.
 */
export function layOutDesign<E extends DesignElement>(
  root: E,
  { childrenOf, roomOf, measure }: DesignLayoutSource<E>,
): ReadonlyMap<string, DesignLayoutRect> {
  const places = new Map<string, DesignLayoutRect>();
  const naturals = new Map<string, number>();
  const heights = new Map<string, number>();
  const shownIn = ({ id }: E) => childrenOf(id).filter(isInDesignFlow);
  const isInner = (element: E) => element === root || isLaidOutWithin(element);

  /** As wide as what it holds. */
  const naturalWidth = (element: E, layout: DesignAutoLayout): number => {
    const known = naturals.get(element.id);
    if (known !== undefined) return known;
    const widths = shownIn(element).map((child) => contentWidth(child, layout));
    const { gap, padding } = layout;
    const inside =
      layout.direction === "column"
        ? Math.max(0, ...widths)
        : sum(widths) + gap * Math.max(0, widths.length - 1);
    const width = inside + padding.left + padding.right;
    naturals.set(element.id, width);
    return width;
  };
  /** The width an element asks for, before any room is shared out. */
  const contentWidth = (element: E, holder: DesignAutoLayout): number => {
    const { horizontal } = roomSizing(element, holder);
    if (horizontal === "fixed") {
      return Math.max(roomOf(element).width, leastOf(element, "width"));
    }
    if (element.type === "text") return measure(element, null).width;
    const layout = autoLayoutOf(element);
    return layout === null || !isInner(element) ? 0 : naturalWidth(element, layout);
  };
  /** The height it asks for, once it has its width. */
  const contentHeight = (element: E, holder: DesignAutoLayout, width: number): number => {
    const { horizontal, vertical } = roomSizing(element, holder);
    if (vertical === "fixed") {
      return Math.max(roomOf(element).height, leastOf(element, "height"));
    }
    if (element.type === "text") {
      const isNatural = horizontal === "hug" && width === measure(element, null).width;
      return measure(element, isNatural ? null : width).height;
    }
    const layout = autoLayoutOf(element);
    if (layout === null || !isInner(element)) return 0;
    const key = `${element.id} ${width}`;
    const known = heights.get(key) ?? arrange(element, layout, width, null, false);
    heights.set(key, known);
    return known;
  };

  /** Lays out what `element` holds and gives its height, which is that of its content for null. */
  const arrange = (
    element: E,
    layout: DesignAutoLayout,
    width: number,
    height: number | null,
    isFinal: boolean,
  ): number => {
    const { direction, gap, crossGap, padding, align, justify } = layout;
    const isRow = direction === "row";
    const across = Math.max(0, width - padding.left - padding.right);
    const items = shownIn(element).map((child) => {
      const sizing = roomSizing(child, layout);
      const isStretched = stretchedSides(child, layout).length > 0;
      return {
        child,
        ...sizing,
        isWidened: !isRow && (sizing.horizontal === "fill" || isStretched),
        isHeightened: isRow && (sizing.vertical === "fill" || isStretched),
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      };
    });
    for (const item of items) {
      const least = leastOf(item.child, "width");
      item.width = item.isWidened
        ? Math.max(across, least)
        : isRow && item.horizontal === "fill"
          ? least
          : contentWidth(item.child, layout);
    }
    const lines: Array<Array<(typeof items)[number]>> = [];
    let left = 0;
    for (const item of items) {
      const line = lines.at(-1);
      // Past what rounding adds.
      if (line === undefined || (layout.wrap && item.width + gap > left + 0.01)) {
        lines.push([item]);
        left = across - item.width;
      } else {
        line.push(item);
        left -= item.width + gap;
      }
    }
    /** The room each line leaves along it, once what fills it has taken its share. */
    const share = (line: ReadonlyArray<(typeof items)[number]>, length: Length, whole: number) => {
      const side = length === "width" ? "horizontal" : "vertical";
      const filling = line.filter((item) => item[side] === "fill");
      // As in CSS, the padding of a frame comes first, and each gets as much on top of it.
      for (const item of filling) item[length] = leastOf(item.child, length);
      const room = whole - gap * (line.length - 1) - sum(line.map((item) => item[length]));
      if (filling.length === 0 || room < 0) return room;
      for (const item of filling) item[length] += room / filling.length;
      return 0;
    };
    /** Where the first one starts, and what goes between each two beside the gap. */
    const spare = (room: number, count: number) => {
      if (justify === "space-between" && count > 1 && room > 0) {
        return { start: 0, between: room / (count - 1) };
      }
      const start = justify === "center" ? room / 2 : justify === "end" ? room : 0;
      return { start, between: 0 };
    };
    const aligned = (room: number) => (align === "center" ? room / 2 : align === "end" ? room : 0);

    if (isRow) {
      const rooms = lines.map((line) => share(line, "width", across));
      for (const item of items) item.height = contentHeight(item.child, layout, item.width);
      const tall = lines.map((line) => Math.max(0, ...line.map((item) => item.height)));
      const content = sum(tall) + crossGap * Math.max(0, lines.length - 1);
      const total = height ?? content + padding.top + padding.bottom;
      if (!isFinal) return total;
      const down = Math.max(0, total - padding.top - padding.bottom);
      const over = down - content;
      const isStretched = align === "stretch" && over > 0;
      let y = padding.top + (layout.wrap ? aligned(over) : 0);
      lines.forEach((line, index) => {
        const cross = layout.wrap ? tall[index]! + (isStretched ? over / lines.length : 0) : down;
        const { start, between } = spare(rooms[index]!, line.length);
        let x = padding.left + start;
        for (const item of line) {
          if (item.isHeightened) item.height = Math.max(cross, leastOf(item.child, "height"));
          item.x = x;
          item.y = y + (item.isHeightened ? 0 : aligned(cross - item.height));
          x += item.width + gap + between;
        }
        y += cross + crossGap;
      });
    } else {
      for (const item of items) item.height = contentHeight(item.child, layout, item.width);
      const content = sum(items.map((item) => item.height)) + gap * Math.max(0, items.length - 1);
      const total = height ?? content + padding.top + padding.bottom;
      if (!isFinal) return total;
      const down = Math.max(0, total - padding.top - padding.bottom);
      const { start, between } = spare(share(items, "height", down), items.length);
      let y = padding.top + start;
      for (const item of items) {
        item.x = padding.left + (item.isWidened ? 0 : aligned(across - item.width));
        item.y = y;
        y += item.height + gap + between;
      }
    }
    for (const { child, x, y, width: wide, height: tall } of items) {
      const place = { x: rounded(x), y: rounded(y), width: rounded(wide), height: rounded(tall) };
      places.set(child.id, place);
      const inner = isInner(child) ? autoLayoutOf(child) : null;
      if (inner !== null) arrange(child, inner, wide, tall, true);
    }
    return height ?? 0;
  };

  const layout = autoLayoutOf(root);
  if (layout === null) return places;
  const { horizontal, vertical } = sizingOf(root, null);
  const width =
    horizontal === "hug"
      ? naturalWidth(root, layout)
      : Math.max(numberOr(root.props.width, 0), leastOf(root, "width"));
  const height =
    vertical === "hug"
      ? arrange(root, layout, width, null, false)
      : Math.max(numberOr(root.props.height, 0), leastOf(root, "height"));
  arrange(root, layout, width, height, true);
  places.set(root.id, { x: 0, y: 0, width: rounded(width), height: rounded(height) });
  return places;
}
const sum = (values: ReadonlyArray<number>) => values.reduce((total, value) => total + value, 0);

/** The names CSS gives to the same settings, for a frame that lays out what it holds. */
export const designLayoutCss = (layout: DesignAutoLayout): Readonly<Record<string, string>> => {
  const { direction, wrap, gap, crossGap, padding, align, justify } = layout;
  const place = (value: string) => (value === "start" || value === "end" ? `flex-${value}` : value);
  return {
    display: "flex",
    "flex-direction": direction,
    ...(wrap && { "flex-wrap": "wrap", "align-content": place(align) }),
    gap: wrap ? `${crossGap}px ${gap}px` : `${gap}px`,
    padding: `${padding.top}px ${padding.right}px ${padding.bottom}px ${padding.left}px`,
    "align-items": place(align),
    "justify-content": place(justify),
    "box-sizing": "border-box",
  };
};

/**
 * The size of an element in CSS, in the frame that lays it out, or without one. `room` is the size
 * of what has its own. A turned element takes the room of the upright box around it.
 */
export function designSizeCss(
  element: Element,
  holder: DesignAutoLayout | null,
  room: DesignLayoutSize,
): Readonly<Record<string, string>> {
  const { horizontal, vertical } = roomSizing(element, holder);
  const isRow = holder?.direction === "row";
  const isStretched = stretchedSides(element, holder).includes("horizontal");
  const along = isRow ? horizontal : vertical;
  const across = isRow ? vertical : horizontal;
  return {
    ...(holder !== null &&
      (along === "fill"
        ? { flex: "1 1 0%", [isRow ? "min-width" : "min-height"]: "0" }
        : { flex: "none" })),
    ...(holder !== null && across === "fill" && { "align-self": "stretch" }),
    ...(horizontal === "fixed" && { width: `${room.width}px` }),
    ...(horizontal === "hug" && !isStretched && { width: "max-content" }),
    ...(vertical === "fixed" && { height: `${room.height}px` }),
  };
}

export interface DesignLooseItem {
  readonly id: string;
  /** Around all of it, in the frame. */
  readonly rect: DesignLayoutRect;
}

/** The middle of a list of numbers, 0 for none. */
const median = (values: ReadonlyArray<number>) => {
  const sorted = [...values].sort((one, other) => one - other);
  const half = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};

const AXES = { x: "width", y: "height" } as const;
type Axis = keyof typeof AXES;
const end = (rect: DesignLayoutRect, axis: Axis) => rect[axis] + rect[AXES[axis]];
const middle = (rect: DesignLayoutRect, axis: Axis) => rect[axis] + rect[AXES[axis]] / 2;
const byMiddle = (axis: Axis) => (one: DesignLooseItem, other: DesignLooseItem) =>
  middle(one.rect, axis) - middle(other.rect, axis);

/** Elements that stand side by side, line by line from the top, each from left to right. */
function linesOf(items: ReadonlyArray<DesignLooseItem>) {
  const lines: Array<{ top: number; bottom: number; held: Array<DesignLooseItem> }> = [];
  for (const item of [...items].sort(byMiddle("y"))) {
    const { rect } = item;
    const line = lines.at(-1);
    const shared =
      line === undefined ? 0 : Math.min(line.bottom, end(rect, "y")) - Math.max(line.top, rect.y);
    if (
      line === undefined ||
      shared * 2 < Math.min(rect.height, line.bottom - line.top) ||
      shared <= 0
    ) {
      lines.push({ top: rect.y, bottom: end(rect, "y"), held: [item] });
      continue;
    }
    line.top = Math.min(line.top, rect.y);
    line.bottom = Math.max(line.bottom, end(rect, "y"));
    line.held.push(item);
  }
  return lines.map(({ held }) => held.sort(byMiddle("x")));
}

/** The order in which elements that were put down by hand are read. */
export const readingOrder = (
  items: ReadonlyArray<DesignLooseItem>,
  direction: "row" | "column",
): ReadonlyArray<string> =>
  (direction === "column" ? [...items].sort(byMiddle("y")) : linesOf(items).flat()).map(
    ({ id }) => id,
  );

/** What a hand misses when it lines elements up. */
const SLACK = 4;
/** For a frame that holds nothing yet. */
const USUAL = 16;
const evenPadding = (all: number) => ({ top: all, right: all, bottom: all, left: all });

/** The layout that is the closest to where elements were put by hand, in a frame that keeps its size. */
export function layoutFrom(
  frame: DesignLayoutSize,
  items: ReadonlyArray<DesignLooseItem>,
): {
  /** The settings of the frame. */
  readonly layout: DesignProps;
  readonly order: ReadonlyArray<string>;
  /** Those as wide as a column, or as tall as a row, which may go on filling it. */
  readonly filling: ReadonlySet<string>;
} {
  if (items.length === 0) {
    const layout = { mode: "column", gap: USUAL, padding: evenPadding(USUAL) };
    return { layout, order: [], filling: new Set() };
  }
  const lines = linesOf(items);
  const isRow = lines.length === 1 && items.length > 1;
  const wraps = lines.length > 1 && lines.some((line) => line.length > 1);
  const direction = isRow || wraps ? "row" : "column";
  const [along, across]: readonly [Axis, Axis] = direction === "row" ? ["x", "y"] : ["y", "x"];
  const between = (row: ReadonlyArray<DesignLooseItem>, axis: Axis) =>
    row.slice(1).map(({ rect }, index) => rect[axis] - end(row[index]!.rect, axis));
  const whole = (value: number) => Math.max(0, Math.round(value));
  const ordered = lines.flat();
  const gap = whole(
    median(
      direction === "row" ? lines.flatMap((line) => between(line, "x")) : between(ordered, "y"),
    ),
  );
  const rects = items.map(({ rect }) => rect);
  const least = (axis: Axis) => Math.min(...rects.map((rect) => rect[axis]));
  const most = (axis: Axis) => Math.max(...rects.map((rect) => end(rect, axis)));
  const before = { x: whole(least("x")), y: whole(least("y")) };
  const after = { x: whole(frame.width - most("x")), y: whole(frame.height - most("y")) };

  const spreadOf = (of: (rect: DesignLayoutRect) => number) => {
    const values = rects.map(of);
    return Math.max(...values) - Math.min(...values);
  };
  const spreads = [
    ["start", spreadOf((rect) => rect[across])],
    ["center", spreadOf((rect) => middle(rect, across))],
    ["end", spreadOf((rect) => end(rect, across))],
  ] as const;
  const align = wraps
    ? "start"
    : spreads.reduce((best, each) => (each[1] < best[1] - SLACK ? each : best))[0];

  /** The side elements do not lean on is as wide as the other one, unless they reach it too. */
  const sides = (axis: Axis, leaning: "start" | "center" | "end") => {
    const [start, stop] = [before[axis], after[axis]];
    const least = Math.abs(start - stop) <= SLACK ? null : Math.min(start, stop);
    return {
      start: leaning === "end" ? (least ?? start) : start,
      end: leaning === "start" ? (least ?? stop) : stop,
    };
  };
  const main = sides(along, "start");
  const cross = sides(across, align);
  if (wraps) {
    const lengths = lines.map(
      (line) => sum(line.map(({ rect }) => rect.width)) + gap * (line.length - 1),
    );
    const widest = Math.max(...lengths);
    const room = frame.width - main.start - main.end;
    const isKept =
      widest <= room &&
      lines.slice(1).every(([first], index) => lengths[index]! + gap + first!.rect.width > room);
    // Exactly as wide as the longest line, so what is under it does not come up.
    if (!isKept) main.end = Math.max(0, Math.floor(frame.width - main.start - widest));
  }
  const [x, y] = direction === "row" ? [main, cross] : [cross, main];
  const inside = frame[AXES[across]] - cross.start - cross.end;
  const filling = wraps
    ? []
    : items.filter(({ rect }) => Math.abs(rect[AXES[across]] - inside) <= SLACK);
  const tops = lines.map((line) => Math.min(...line.map(({ rect }) => rect.y)));
  const bottoms = lines.map((line) => Math.max(...line.map(({ rect }) => end(rect, "y"))));
  return {
    layout: {
      mode: direction,
      gap,
      ...(wraps && {
        wrap: true,
        crossGap: whole(median(tops.slice(1).map((top, index) => top - bottoms[index]!))),
      }),
      padding: { top: y.start, right: x.end, bottom: y.end, left: x.start },
      ...(align !== "start" && { align }),
    },
    order: (direction === "row" ? ordered : [...items].sort(byMiddle("y"))).map(({ id }) => id),
    filling: new Set(filling.map(({ id }) => id)),
  };
}
