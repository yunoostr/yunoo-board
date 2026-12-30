/** The rectangle that a hand cuts an image to. In units of the page, from the image's own corner. */
import { type DesignHandle, type DesignPlace, plus, rounded, turned } from "../designGeometry";
import type { DesignPoint, DesignRect, DesignSize } from "../designView";
import { type DesignImageLayout, WHOLE_IMAGE } from "./imageLayout";

/** Nothing is cut smaller, in shares of the image. */
const SMALLEST = 0.02;
const between = (value: number, least: number, most: number) =>
  Math.max(least, Math.min(most, value));

/** What of the image is seen now, in shares of it. */
export function seenPart({ whole, shown }: DesignImageLayout, box: DesignSize): DesignRect {
  const left = Math.max(0, shown.x);
  const top = Math.max(0, shown.y);
  const right = Math.min(box.width, shown.x + shown.width);
  const bottom = Math.min(box.height, shown.y + shown.height);
  return {
    x: between((left - whole.x) / whole.width, 0, 1),
    y: between((top - whole.y) / whole.height, 0, 1),
    width: between((right - left) / whole.width, 0, 1),
    height: between((bottom - top) / whole.height, 0, 1),
  };
}

/** In shares, from a rectangle in units, and back. */
const sharesOf = (rect: DesignRect, image: DesignSize): DesignRect => ({
  x: rect.x / image.width,
  y: rect.y / image.height,
  width: rect.width / image.width,
  height: rect.height / image.height,
});
export const unitsOf = (part: DesignRect, image: DesignSize): DesignRect => ({
  x: part.x * image.width,
  y: part.y * image.height,
  width: part.width * image.width,
  height: part.height * image.height,
});

/** The part once its handle was dragged `by`, or all of it for a handle that holds no side. */
export function draggedPart(
  part: DesignRect,
  image: DesignSize,
  handle: DesignHandle,
  by: DesignPoint,
  /** Width by height. Null leaves both free. */
  ratio: number | null,
): DesignRect {
  const rect = unitsOf(part, image);
  if (handle.x === 0 && handle.y === 0) {
    return sharesOf(
      {
        ...rect,
        x: between(rect.x + by.x, 0, image.width - rect.width),
        y: between(rect.y + by.y, 0, image.height - rect.height),
      },
      image,
    );
  }
  const along = (side: -1 | 0 | 1, start: number, length: number, pull: number, all: number) => {
    const room = side === 0 ? length : side === 1 ? all - start : start + length;
    return { room, wanted: between(length + side * pull, Math.min(room, all * SMALLEST), room) };
  };
  const across = along(handle.x, rect.x, rect.width, by.x, image.width);
  const down = along(handle.y, rect.y, rect.height, by.y, image.height);
  let [width, height] = [across.wanted, down.wanted];
  if (ratio !== null) {
    width = Math.min(Math.max(width, height * ratio), across.room, down.room * ratio);
    height = width / ratio;
  }
  return sharesOf(
    {
      x: handle.x === -1 ? rect.x + rect.width - width : rect.x,
      y: handle.y === -1 ? rect.y + rect.height - height : rect.y,
      width,
      height,
    },
    image,
  );
}

/** The part in another shape: around the same middle and about as large, as far as the image goes. */
export function partOfRatio(part: DesignRect, image: DesignSize, ratio: number): DesignRect {
  const rect = unitsOf(part, image);
  const width = Math.min(
    Math.sqrt(rect.width * rect.height * ratio),
    image.width,
    image.height * ratio,
  );
  const height = width / ratio;
  return sharesOf(
    {
      x: between(rect.x + (rect.width - width) / 2, 0, image.width - width),
      y: between(rect.y + (rect.height - height) / 2, 0, image.height - height),
      width,
      height,
    },
    image,
  );
}

/** Where a part of the image is on the page, for an image whose box is at `place`. */
export function placeOfPart(
  place: DesignPlace,
  { whole }: DesignImageLayout,
  part: DesignRect,
): DesignPlace {
  const { x, y, width, height } = unitsOf(part, whole);
  const fromMiddle = {
    x: whole.x + x + width / 2 - place.width / 2,
    y: whole.y + y + height / 2 - place.height / 2,
  };
  return {
    angle: place.angle,
    middle: plus(place.middle, turned(fromMiddle, place.angle)),
    width,
    height,
  };
}

/** As it is kept. Null for all of the image. */
export function cropSetting(part: DesignRect) {
  const [x, y] = [rounded(part.x, 6), rounded(part.y, 6)];
  const crop = {
    x,
    y,
    width: rounded(Math.min(part.width, 1 - x), 6),
    height: rounded(Math.min(part.height, 1 - y), 6),
  };
  return (["x", "y", "width", "height"] as const).every(
    (side) => Math.abs(crop[side] - WHOLE_IMAGE[side]) < 1e-5,
  )
    ? null
    : crop;
}
