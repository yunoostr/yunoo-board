import { describe, expect, it } from "vite-plus/test";

import { cropSetting, draggedPart, partOfRatio, placeOfPart, seenPart } from "./imageCrop";
import { adjustFilter, cropOf, imageLayout, showsCut, WHOLE_IMAGE } from "./imageLayout";

const PHOTO = { width: 400, height: 200 };
const SQUARE = { width: 100, height: 100 };
const LEFT_HALF = { x: 0, y: 0, width: 0.5, height: 1 };

describe("where an image goes in its box", () => {
  it("covers it, fits inside, takes its shape, or repeats from the corner", () => {
    const whole = (fit: "cover" | "contain" | "stretch" | "tile") =>
      imageLayout(PHOTO, SQUARE, fit).whole;
    expect(whole("cover")).toEqual({ x: -50, y: 0, width: 200, height: 100 });
    expect(whole("contain")).toEqual({ x: 0, y: 25, width: 100, height: 50 });
    expect(whole("stretch")).toEqual({ x: 0, y: 0, ...SQUARE });
    expect(whole("tile")).toEqual({ x: 0, y: 0, ...PHOTO });
  });

  it("shows only what a crop leaves, and says when the box has room for the rest", () => {
    const inside = imageLayout(PHOTO, { width: 200, height: 100 }, "contain", LEFT_HALF);
    expect(inside.shown).toEqual({ x: 50, y: 0, width: 100, height: 100 });
    expect(showsCut(inside, { width: 200, height: 100 })).toBe(true);
    expect(showsCut(imageLayout(PHOTO, SQUARE, "cover", LEFT_HALF), SQUARE)).toBe(false);
  });

  it("takes a crop that leaves nothing for none", () => {
    expect(cropOf({ x: 1, y: 0, width: 0.5, height: 1 })).toEqual(WHOLE_IMAGE);
    expect(cropOf({ x: 0.5, y: 0, width: 1, height: 1 })).toMatchObject({ width: 0.5 });
  });

  it("changes nothing of an image without adjustments", () => {
    expect(adjustFilter({ brightness: 0 })).toBeUndefined();
    expect(adjustFilter({ brightness: 0.5, saturation: -1 })).toBe("brightness(1.5) saturate(0)");
  });
});

describe("cropping", () => {
  it("starts from what is seen", () => {
    const layout = imageLayout(PHOTO, SQUARE, "cover");
    expect(seenPart(layout, SQUARE)).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
  });

  it("never goes past the image, whatever the drag", () => {
    const corner = { x: 1, y: 1 } as const;
    const part = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    const far = { x: 5000, y: 5000 };
    expect(draggedPart(part, PHOTO, corner, far, null)).toMatchObject({
      width: 0.75,
      height: 0.75,
    });
    const square = draggedPart(part, PHOTO, corner, far, 1);
    expect([square.width * 400, square.height * 200]).toEqual([150, 150]);
    expect(draggedPart(part, PHOTO, { x: 0, y: 0 }, far, 1)).toMatchObject({ x: 0.5, y: 0.5 });
    const back = draggedPart(part, PHOTO, corner, { x: -5000, y: -5000 }, null);
    expect(back.width).toBeGreaterThan(0);
  });

  it("takes another shape around the same middle, inside the image", () => {
    const part = partOfRatio(WHOLE_IMAGE, PHOTO, 1);
    expect(part).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
  });

  it("leaves each point of the image where it was on the page, turned or not", () => {
    const place = { middle: { x: 500, y: 300 }, angle: 90, ...SQUARE };
    const layout = imageLayout(PHOTO, SQUARE, "cover");
    // The left half of what is seen: a quarter turn puts it above.
    const next = placeOfPart(place, layout, { x: 0.25, y: 0, width: 0.25, height: 1 });
    expect(next).toMatchObject({ angle: 90, width: 50, height: 100 });
    expect(next.middle.x).toBeCloseTo(500);
    expect(next.middle.y).toBeCloseTo(275);
  });

  it("keeps no crop for the whole image", () => {
    expect(cropSetting({ x: 0, y: 1e-9, width: 1, height: 1 })).toBeNull();
    expect(cropSetting(LEFT_HALF)).toEqual(LEFT_HALF);
  });
});
