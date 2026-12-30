/**
 * Where a phone looks at a page. A finger goes from one screen of the drawing to the next, and two
 * fingers zoom. All of it is worked out here, from the drawing's own places.
 */
import type { DesignPhoneScreen } from "@yunoo/shared/designPhone";

import { uprightAround } from "../designGeometry";
import { type DesignTree, outlinePlace } from "../designTree";
import {
  boundsOf,
  type DesignCamera,
  type DesignPoint,
  type DesignRect,
  type DesignSize,
} from "../designView";

/** A frame of the page, which the phone shows one at a time. */
export interface PhoneScreen extends DesignPhoneScreen {
  readonly rect: DesignRect;
}
export interface PhoneView {
  /** As they are read, row by row. Never empty. */
  readonly screens: ReadonlyArray<PhoneScreen>;
  readonly currentId: string;
  readonly size: DesignSize;
  readonly isTrying: boolean;
  /** What a comment is written on, which is then shown and not its screen. */
  readonly focus: DesignRect | null;
}

/** The screen of a page that has no frame: all that it holds. */
export const WHOLE_PAGE = "";
/** Around a screen, so the next ones are seen beside it. */
const MARGIN = { x: 20, y: 12 };
/** Below this share of the width, a long screen is shown from its top and not whole. */
const NARROW = 0.42;
const LARGEST = 2;
/** The same for an element a comment is written on, which may be tiny. */
const LARGEST_FOCUS = 3;
/** How far past the edge of a screen a finger goes on to the next, in shares of the view. */
const FAR = 0.16;
/** How long a movement goes on after the finger, in milliseconds. */
const GLIDE = 180;

const right = (rect: DesignRect) => rect.x + rect.width;
const bottom = (rect: DesignRect) => rect.y + rect.height;
const middle = (rect: DesignRect): DesignPoint => ({
  x: rect.x + rect.width / 2,
  y: rect.y + rect.height / 2,
});

/** Row by row: a row is all that stands beside its first one. */
function asRead(screens: ReadonlyArray<PhoneScreen>): ReadonlyArray<PhoneScreen> {
  const rows: Array<{ readonly foot: number; readonly screens: Array<PhoneScreen> }> = [];
  for (const screen of screens.toSorted((one, other) => one.rect.y - other.rect.y)) {
    const row = rows.at(-1);
    if (row !== undefined && middle(screen.rect).y < row.foot) row.screens.push(screen);
    else rows.push({ foot: bottom(screen.rect), screens: [screen] });
  }
  return rows.flatMap((row) => row.screens.toSorted((one, other) => one.rect.x - other.rect.x));
}

/** The frames of the page, or all of it when it has none. Empty for a page with nothing to see. */
export function phoneScreens(tree: DesignTree): ReadonlyArray<PhoneScreen> {
  const shown = tree.top.filter(({ element }) => element.props.hidden !== true);
  const frames = shown.filter(({ element }) => element.type === "frame");
  if (frames.length > 0) {
    return asRead(
      frames.map((node) => {
        const { name } = node.element.props;
        return {
          id: node.element.id,
          name: typeof name === "string" && name !== "" ? name : null,
          rect: uprightAround(outlinePlace(tree, node)),
        };
      }),
    );
  }
  const rect = boundsOf(shown.map(({ ink }) => ink));
  return rect === null ? [] : [{ id: WHOLE_PAGE, name: null, rect }];
}

export const currentScreen = ({ screens, currentId }: Pick<PhoneView, "screens" | "currentId">) =>
  screens.find(({ id }) => id === currentId) ?? screens[0]!;

/** How a screen is looked at when nobody zoomed: whole, or from its top when it is a long one. */
export function atRest({ rect }: PhoneScreen, { size, isTrying }: PhoneView): DesignCamera {
  const margin = isTrying ? { x: 0, y: 0 } : MARGIN;
  const wide = Math.max(1, size.width - 2 * margin.x) / Math.max(1, rect.width);
  const high = Math.max(1, size.height - 2 * margin.y) / Math.max(1, rect.height);
  const isLong = isTrying ? high < wide : high * rect.width < NARROW * size.width;
  const zoom = isTrying ? wide : Math.min(LARGEST, isLong ? wide : Math.min(wide, high));
  const { x, y } = middle(rect);
  return { x, y: isLong ? rect.y + (size.height / 2 - margin.y) / zoom : y, zoom };
}

/** Where the view comes to rest: on its screen, or on the element a comment is written on. */
export function atRestNow(view: PhoneView): DesignCamera {
  const { focus, size } = view;
  if (focus === null) return atRest(currentScreen(view), view);
  const wide = Math.max(1, size.width - 2 * MARGIN.y) / Math.max(1, focus.width);
  const high = Math.max(1, size.height - 2 * MARGIN.y) / Math.max(1, focus.height);
  return { ...middle(focus), zoom: Math.min(LARGEST_FOCUS, wide, high) };
}

/** The same zoom, without going past the edges of `rect`: a side that fits is in the middle. */
export function bounded(camera: DesignCamera, rect: DesignRect, { size, isTrying }: PhoneView) {
  const margin = isTrying ? { x: 0, y: 0 } : MARGIN;
  const along = (at: number, from: number, to: number, room: number, around: number) => {
    const half = (room / 2 - around) / camera.zoom;
    return to - from <= 2 * half ? (from + to) / 2 : Math.min(to - half, Math.max(from + half, at));
  };
  return {
    x: along(camera.x, rect.x, right(rect), size.width, margin.x),
    y: along(camera.y, rect.y, bottom(rect), size.height, margin.y),
    zoom: camera.zoom,
  };
}

const distance = (point: DesignPoint, rect: DesignRect) =>
  Math.hypot(
    Math.max(rect.x - point.x, 0, point.x - right(rect)),
    Math.max(rect.y - point.y, 0, point.y - bottom(rect)),
  );
const nearest = (screens: ReadonlyArray<PhoneScreen>, point: DesignPoint) =>
  screens.reduce((best, screen) =>
    distance(point, screen.rect) < distance(point, best.rect) ? screen : best,
  );

/** The screen beside the current one, on the side a finger uncovers. Sideways, else the next one read. */
function beside(
  { screens }: PhoneView,
  current: PhoneScreen,
  axis: "x" | "y",
  way: 1 | -1,
): PhoneScreen | undefined {
  const across = axis === "x" ? "y" : "x";
  const side = { x: "width", y: "height" } as const;
  const from = middle(current.rect);
  const facing = screens.filter(({ rect }) => {
    const isAhead = (middle(rect)[axis] - from[axis]) * way > 0;
    const isFacing =
      rect[across] < current.rect[across] + current.rect[side[across]] &&
      current.rect[across] < rect[across] + rect[side[across]];
    return isAhead && isFacing;
  });
  if (facing.length > 0) return nearest(facing, from);
  const ahead = screens.filter(({ rect }) => (middle(rect).y - from.y) * way > 0);
  if (axis === "y") return ahead.length > 0 ? nearest(ahead, from) : undefined;
  return screens[screens.indexOf(current) + way];
}

/** Where the view goes when the fingers are lifted. `speed` is the drawing's, in pixels a millisecond. */
export function released(
  view: PhoneView,
  camera: DesignCamera,
  speed: DesignPoint,
): { readonly id: string; readonly camera: DesignCamera } {
  const { screens, size, isTrying } = view;
  const thrown = {
    x: camera.x - (speed.x * GLIDE) / camera.zoom,
    y: camera.y - (speed.y * GLIDE) / camera.zoom,
    zoom: camera.zoom,
  };
  const current = currentScreen(view);
  const rest = atRest(current, view);
  if (!isTrying && camera.zoom < rest.zoom * 0.95) {
    // Seen from afar, the page is one drawing.
    const all = boundsOf(screens.map(({ rect }) => rect))!;
    return { id: nearest(screens, thrown).id, camera: bounded(thrown, all, view) };
  }
  const isZoomed = camera.zoom > rest.zoom * 1.05;
  const at = isZoomed ? thrown : { ...thrown, zoom: rest.zoom };
  const inside = bounded(at, current.rect, view);
  const past = { x: (at.x - inside.x) * at.zoom, y: (at.y - inside.y) * at.zoom };
  const axis = Math.abs(past.x) >= Math.abs(past.y) ? "x" : "y";
  const isFar = Math.abs(past[axis]) > FAR * (axis === "x" ? size.width : size.height);
  const next = isFar ? beside(view, current, axis, past[axis] > 0 ? 1 : -1) : undefined;
  return next === undefined
    ? { id: current.id, camera: inside }
    : { id: next.id, camera: atRest(next, view) };
}

/** The farthest and the closest that two fingers go. */
export function zoomLimits(view: PhoneView): { readonly least: number; readonly most: number } {
  const rest = atRest(currentScreen(view), view).zoom;
  if (view.isTrying) return { least: rest, most: rest };
  const { width, height } = boundsOf(view.screens.map(({ rect }) => rect))!;
  const all = Math.min(view.size.width / width, view.size.height / height) * 0.9;
  return { least: Math.min(rest, all), most: Math.max(8, rest * 4) };
}
