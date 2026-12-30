import type { DesignElement, DesignProps } from "@yunoo/contracts";

/** What the canvas shows: the point of the page at its middle, and how large. */
export interface DesignCamera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}
export interface DesignPoint {
  readonly x: number;
  readonly y: number;
}
export interface DesignSize {
  readonly width: number;
  readonly height: number;
}
export interface DesignRect extends DesignPoint, DesignSize {}

const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 32;
const ZOOM_STEPS = [0.02, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 8, 16, 32];
/** Space kept around what is brought into view, on screen: a frame's name goes there too. */
const MARGIN = 72;
/** Between a new frame and the ones that are there. */
const FRAME_GAP = 80;

const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export const nextZoom = (zoom: number, by: 1 | -1): number =>
  by === 1
    ? (ZOOM_STEPS.find((step) => step > zoom * 1.001) ?? MAX_ZOOM)
    : (ZOOM_STEPS.findLast((step) => step < zoom * 0.999) ?? MIN_ZOOM);

/** `x` and `y` in screen pixels, as the content moves. */
export const panned = (camera: DesignCamera, x: number, y: number): DesignCamera => ({
  ...camera,
  x: camera.x - x / camera.zoom,
  y: camera.y - y / camera.zoom,
});

/** The page's point under `at`, which is measured from the middle of the canvas. */
export const pointAt = (camera: DesignCamera, at: DesignPoint): DesignPoint => ({
  x: camera.x + at.x / camera.zoom,
  y: camera.y + at.y / camera.zoom,
});

/** Where the pointer is, measured from the middle of the canvas. */
export const fromMiddle = (
  viewport: Element,
  event: { readonly clientX: number; readonly clientY: number },
): DesignPoint => {
  const box = viewport.getBoundingClientRect();
  return {
    x: event.clientX - box.left - box.width / 2,
    y: event.clientY - box.top - box.height / 2,
  };
};

/** Another zoom, with the page's point under `at` staying there. */
export const zoomedAt = (camera: DesignCamera, zoom: number, at: DesignPoint): DesignCamera => {
  const next = clampZoom(zoom);
  const point = pointAt(camera, at);
  return { x: point.x - at.x / next, y: point.y - at.y / next, zoom: next };
};

export const visibleRect = (camera: DesignCamera, size: DesignSize): DesignRect => ({
  x: camera.x - size.width / 2 / camera.zoom,
  y: camera.y - size.height / 2 / camera.zoom,
  width: size.width / camera.zoom,
  height: size.height / camera.zoom,
});

export const grown = (rect: DesignRect, x: number, y: number): DesignRect => ({
  x: rect.x - x,
  y: rect.y - y,
  width: rect.width + 2 * x,
  height: rect.height + 2 * y,
});

export const contains = (outer: DesignRect, inner: DesignRect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

export const touches = (a: DesignRect, b: DesignRect) =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

export function boundsOf(rects: ReadonlyArray<DesignRect>): DesignRect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y,
  };
}

const margins = (size: DesignSize) => ({
  x: Math.min(MARGIN, size.width * 0.08),
  y: Math.min(MARGIN, size.height * 0.15),
});

/** All of `rect`, in the middle, never larger than `largest`, with `below` pixels free under it. */
export function fitted(rect: DesignRect, size: DesignSize, largest = 1, below = 0): DesignCamera {
  const margin = margins(size);
  const free = Math.min(below, size.height * 0.3);
  const zoom = Math.min(
    largest,
    (size.width - 2 * margin.x) / Math.max(1, rect.width),
    (size.height - 2 * margin.y - free) / Math.max(1, rect.height),
  );
  const kept = clampZoom(zoom);
  return {
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2 + free / 2 / kept,
    zoom: kept,
  };
}

/** The same view when `rect` is all in it; else one that shows it, at the same zoom if it fits. */
export function revealed(camera: DesignCamera, rect: DesignRect, size: DesignSize): DesignCamera {
  const margin = margins(size);
  const wanted = grown(rect, margin.x / camera.zoom, margin.y / camera.zoom);
  const seen = visibleRect(camera, size);
  if (contains(seen, wanted)) return camera;
  return wanted.width > seen.width || wanted.height > seen.height
    ? fitted(rect, size, camera.zoom)
    : { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, zoom: camera.zoom };
}

const number = (value: DesignProps[string] | undefined) => (typeof value === "number" ? value : 0);

/** Each element object is measured once: it changes whenever its settings do. */
const rects = new WeakMap<DesignElement, DesignRect>();
export function rectOf(element: DesignElement): DesignRect {
  const known = rects.get(element);
  if (known !== undefined) return known;
  const { x, y, width, height } = element.props;
  const rect = { x: number(x), y: number(y), width: number(width), height: number(height) };
  rects.set(element, rect);
  return rect;
}

/** The rectangle dragged from one point to another, on whole units. `square` for equal sides. */
export function drawnRect(from: DesignPoint, to: DesignPoint, square: boolean): DesignRect {
  const startX = Math.round(from.x);
  const startY = Math.round(from.y);
  let width = Math.round(to.x) - startX;
  let height = Math.round(to.y) - startY;
  if (square) {
    const side = Math.max(Math.abs(width), Math.abs(height));
    width = width < 0 ? -side : side;
    height = height < 0 ? -side : side;
  }
  return {
    x: Math.min(startX, startX + width),
    y: Math.min(startY, startY + height),
    width: Math.abs(width),
    height: Math.abs(height),
  };
}

/** Where a frame of a given size goes: around the middle of an empty page, else after the last. */
export function newFramePlace(
  frames: ReadonlyArray<DesignRect>,
  size: DesignSize,
  middle: DesignPoint,
): DesignRect {
  const last = frames.reduce<DesignRect | null>(
    (found, frame) =>
      found === null || frame.x + frame.width > found.x + found.width ? frame : found,
    null,
  );
  return last === null
    ? {
        ...size,
        x: Math.round(middle.x - size.width / 2),
        y: Math.round(middle.y - size.height / 2),
      }
    : { ...size, x: Math.round(last.x + last.width + FRAME_GAP), y: Math.round(last.y) };
}
