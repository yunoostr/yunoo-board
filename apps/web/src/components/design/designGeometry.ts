/**
 * Where elements are. Every element is placed in the one that holds it, which may itself be turned,
 * so a gesture is worked out on the page and written back in the holder's own space.
 */
import type { DesignPoint, DesignRect, DesignSize } from "./designView";

/** An element's box in the element that holds it, turned around its middle, in degrees. */
export interface DesignBox extends DesignRect {
  readonly rotation: number;
}
/** The inside of an element: where its top left corner is on the page, and how it is turned. */
export interface DesignSpace extends DesignPoint {
  readonly angle: number;
}
/** An element on the page, whatever holds it. */
export interface DesignPlace extends DesignSize {
  readonly middle: DesignPoint;
  readonly angle: number;
}

export const PAGE_SPACE: DesignSpace = { x: 0, y: 0, angle: 0 };

export const plus = (a: DesignPoint, b: DesignPoint): DesignPoint => ({
  x: a.x + b.x,
  y: a.y + b.y,
});
export const minus = (a: DesignPoint, b: DesignPoint): DesignPoint => ({
  x: a.x - b.x,
  y: a.y - b.y,
});

/** `point` turned around the origin. */
export function turned(point: DesignPoint, degrees: number): DesignPoint {
  // Exact when nothing is turned, which is nearly always.
  if (degrees === 0) return point;
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

export const intoSpace = (space: DesignSpace, onPage: DesignPoint): DesignPoint =>
  turned(minus(onPage, space), -space.angle);
export const ontoPage = (space: DesignSpace, inside: DesignPoint): DesignPoint =>
  plus(turned(inside, space.angle), space);

export const middleOf = (rect: DesignRect): DesignPoint => ({
  x: rect.x + rect.width / 2,
  y: rect.y + rect.height / 2,
});

/** The space inside `box`, itself in `space`. */
export function spaceInside(space: DesignSpace, box: DesignBox): DesignSpace {
  const corner = plus(
    middleOf(box),
    turned({ x: -box.width / 2, y: -box.height / 2 }, box.rotation),
  );
  return { ...ontoPage(space, corner), angle: space.angle + box.rotation };
}

/** The top left corner of a turned box, in the element that holds it. A line starts there. */
export const cornerIn = (box: DesignBox): DesignPoint => {
  const { x, y } = spaceInside(PAGE_SPACE, box);
  return { x: rounded(x, 3), y: rounded(y, 3) };
};

export const placeIn = (space: DesignSpace, box: DesignBox): DesignPlace => ({
  middle: ontoPage(space, middleOf(box)),
  angle: space.angle + box.rotation,
  width: box.width,
  height: box.height,
});

export const rounded = (value: number, digits: number) => {
  const scale = 10 ** digits;
  // Never -0, which JSON would lose.
  return Math.round(value * scale) / scale + 0;
};
/** Between -180, left out, and 180. */
export const plainAngle = (degrees: number) => {
  const angle = rounded(((degrees % 360) + 360) % 360, 4);
  return angle > 180 ? rounded(angle - 360, 4) : angle;
};

/** The box that puts an element at `place`, for one that lives in `space`. */
export function boxAt(space: DesignSpace, place: DesignPlace): DesignBox {
  const middle = intoSpace(space, place.middle);
  return {
    x: rounded(middle.x - place.width / 2, 3),
    y: rounded(middle.y - place.height / 2, 3),
    width: rounded(place.width, 3),
    height: rounded(place.height, 3),
    rotation: plainAngle(place.angle - space.angle),
  };
}

/** The upright rectangle around a turned box. */
export function uprightAround({ middle, angle, width, height }: DesignPlace): DesignRect {
  const across = turned({ x: width / 2, y: height / 2 }, angle);
  const along = turned({ x: width / 2, y: -height / 2 }, angle);
  const x = Math.max(Math.abs(across.x), Math.abs(along.x));
  const y = Math.max(Math.abs(across.y), Math.abs(along.y));
  return { x: middle.x - x, y: middle.y - y, width: 2 * x, height: 2 * y };
}

/** How far a drag goes, in whole units. `straight` keeps to the longer axis. */
export function wholeStep(by: DesignPoint, straight: boolean): DesignPoint {
  const isSideways = Math.abs(by.x) >= Math.abs(by.y);
  return {
    x: straight && !isSideways ? 0 : Math.round(by.x),
    y: straight && isSideways ? 0 : Math.round(by.y),
  };
}

export const movedPlace = (place: DesignPlace, by: DesignPoint): DesignPlace => ({
  ...place,
  middle: plus(place.middle, by),
});
/** A place that turns with others, around a point they share. */
export const turnedAround = (
  place: DesignPlace,
  center: DesignPoint,
  degrees: number,
): DesignPlace => ({
  ...place,
  middle: plus(center, turned(minus(place.middle, center), degrees)),
  angle: place.angle + degrees,
});
/** A place that grows with others, from a point that stays. */
export const scaledFrom = (
  { middle, angle, width, height }: DesignPlace,
  still: DesignPoint,
  scale: number,
): DesignPlace => ({
  middle: {
    x: still.x + (middle.x - still.x) * scale,
    y: still.y + (middle.y - still.y) * scale,
  },
  angle,
  width: width * scale,
  height: height * scale,
});
/** The point of a place at a share of its sides: -1 is left or top, 1 is right or bottom. */
export const pointOf = ({ middle, angle, width, height }: DesignPlace, share: DesignPoint) =>
  plus(middle, turned({ x: (share.x * width) / 2, y: (share.y * height) / 2 }, angle));

/** Which sides a handle holds: -1 is left or top, 1 is right or bottom, 0 is neither. */
export interface DesignHandle {
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
}

/**
 * Another size, with the sides opposite `handle` where they were. A negative size goes past them. A
 * side nobody holds keeps its start: from the middle, whole sizes would give half positions.
 */
export function sizedPlace(
  { middle, angle, width, height }: DesignPlace,
  across: number,
  down: number,
  handle: DesignHandle,
): DesignPlace {
  const from = { x: handle.x || 1, y: handle.y || 1 };
  const still = plus(
    middle,
    turned({ x: (-from.x * width) / 2, y: (-from.y * height) / 2 }, angle),
  );
  return {
    angle,
    width: Math.abs(across),
    height: Math.abs(down),
    middle: plus(still, turned({ x: (from.x * across) / 2, y: (from.y * down) / 2 }, angle)),
  };
}

/**
 * The place once the handle was dragged `by`, with the opposite side where it was. Past that side
 * the element grows the other way. `heightFor` is for what decides its own height, as a text does.
 * `isExact` is for a side that a guide holds: it is not put on whole units.
 */
export function resizedPlace(
  place: DesignPlace,
  handle: DesignHandle,
  by: DesignPoint,
  keepsShape: boolean,
  heightFor?: (width: number) => number,
  isExact: { readonly x: boolean; readonly y: boolean } = { x: false, y: false },
): DesignPlace {
  const { width, height, angle } = place;
  const pulled = turned(by, -angle);
  const wholeUnless = (exact: boolean, length: number) =>
    exact ? rounded(length, 3) : Math.round(length);
  // Negative past the opposite side.
  let across = handle.x === 0 ? width : wholeUnless(isExact.x, width + handle.x * pulled.x) || 1;
  let down = handle.y === 0 ? height : wholeUnless(isExact.y, height + handle.y * pulled.y) || 1;
  if (keepsShape && width > 0 && height > 0) {
    const scale = Math.max(
      handle.x === 0 ? 0 : Math.abs(across) / width,
      handle.y === 0 ? 0 : Math.abs(down) / height,
    );
    across = Math.sign(across) * Math.max(1, wholeUnless(isExact.x, width * scale));
    down = Math.sign(down) * Math.max(1, wholeUnless(isExact.y, height * scale));
  } else if (heightFor !== undefined && handle.y === 0) {
    down = heightFor(Math.abs(across));
  }
  return sizedPlace(place, across, down, handle);
}

const degreesTo = (from: DesignPoint, to: DesignPoint) =>
  (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;

const TURN_STEP = 0.1;
const STRAIGHT_TURN_STEP = 15;
/** The place once the pointer went from one point to another around `middle`. */
export function turnedPlace(
  place: DesignPlace,
  middle: DesignPoint,
  from: DesignPoint,
  to: DesignPoint,
  straight: boolean,
): DesignPlace {
  const angle = place.angle + degreesTo(middle, to) - degreesTo(middle, from);
  const step = straight ? STRAIGHT_TURN_STEP : TURN_STEP;
  return { ...place, angle: Math.round(angle / step) * step };
}

/** Both ends of a line, which goes from the left to the right of its box. */
export const lineEnds = ({ middle, angle, width }: DesignPlace) => {
  const half = turned({ x: width / 2, y: 0 }, angle);
  return { start: minus(middle, half), end: plus(middle, half) };
};

export const linePlace = (start: DesignPoint, end: DesignPoint): DesignPlace => ({
  middle: middleOf({ ...start, width: end.x - start.x, height: end.y - start.y }),
  angle: degreesTo(start, end),
  width: Math.hypot(end.x - start.x, end.y - start.y),
  height: 0,
});

/**
 * Where the dragged end of a line goes, on whole units or on another `step`. `straight` for steps of
 * 45 degrees.
 */
export function lineEndAt(
  still: DesignPoint,
  to: DesignPoint,
  straight: boolean,
  step = 1,
): DesignPoint {
  const onStep = (value: number) =>
    step === 1 ? Math.round(value) : rounded(Math.round(value / step) * step, 3);
  const { x, y } = minus(to, still);
  const [wide, tall] = [Math.abs(x), Math.abs(y)];
  if (!straight) return { x: onStep(to.x), y: onStep(to.y) };
  // Half of 45 degrees away from an axis, the diagonal is closer.
  const slope = Math.tan(Math.PI / 8);
  if (tall < wide * slope) return { x: onStep(to.x), y: still.y };
  if (wide < tall * slope) return { x: still.x, y: onStep(to.y) };
  const side = onStep(Math.max(wide, tall));
  return { x: still.x + Math.sign(x) * side, y: still.y + Math.sign(y) * side };
}

const around = (count: number, { width, height }: DesignSize, share: (index: number) => number) =>
  Array.from({ length: count }, (_, index): DesignPoint => {
    const angle = (index / count) * 2 * Math.PI - Math.PI / 2;
    return {
      x: (width / 2) * (1 + Math.cos(angle) * share(index)),
      y: (height / 2) * (1 + Math.sin(angle) * share(index)),
    };
  });
/** The corners of a regular polygon in the ellipse that fills its box, the first one at the top. */
export const polygonPoints = (sides: number, size: DesignSize) => around(sides, size, () => 1);
export const starPoints = (points: number, innerRadius: number, size: DesignSize) =>
  around(2 * points, size, (index) => (index % 2 === 0 ? 1 : innerRadius));

export const isInPolygon = (corners: ReadonlyArray<DesignPoint>, { x, y }: DesignPoint) => {
  let isInside = false;
  corners.forEach((corner, index) => {
    const before = corners.at(index - 1)!;
    if (
      corner.y > y !== before.y > y &&
      x < ((before.x - corner.x) * (y - corner.y)) / (before.y - corner.y) + corner.x
    ) {
      isInside = !isInside;
    }
  });
  return isInside;
};

/** A point given in shares of an element's box, on the page, and back. */
export const pointOfShare = (place: DesignPlace, { x, y }: DesignPoint): DesignPoint =>
  plus(
    place.middle,
    turned({ x: (x - 0.5) * place.width, y: (y - 0.5) * place.height }, place.angle),
  );
export const shareOfPoint = (place: DesignPlace, point: DesignPoint): DesignPoint => {
  const { x, y } = turned(minus(point, place.middle), -place.angle);
  return {
    x: place.width === 0 ? 0.5 : rounded(x / place.width + 0.5, 4),
    y: place.height === 0 ? 0.5 : rounded(y / place.height + 0.5, 4),
  };
};
