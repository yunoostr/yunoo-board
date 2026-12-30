import { CENTERED, placingIn } from "@yunoo/client-runtime/space-image-placing";
import { describe, expect, it } from "vite-plus/test";

import { framedPixels, openedSize } from "./space-picture";

const FRAME = 342;

describe("openedSize", () => {
  it("shrinks a photo to what the frame needs, and never grows one", () => {
    expect(openedSize({ width: 3024, height: 4032 })).toEqual({ width: 2048, height: 2731 });
    expect(openedSize({ width: 300, height: 200 })).toEqual({ width: 300, height: 200 });
  });

  it("keeps a panorama short enough to be drawn", () => {
    expect(openedSize({ width: 16_000, height: 3000 })).toEqual({ width: 4096, height: 768 });
  });
});

describe("framedPixels", () => {
  it("cuts whole pixels that are all in the picture, wherever it was moved", () => {
    const { moved, zoomed } = placingIn(FRAME);
    const pictures = [
      { width: 2048, height: 2731 },
      { width: 401, height: 1799 },
      { width: 3, height: 7 },
    ];
    for (const picture of pictures) {
      for (const zoom of [1, 1.37, 4]) {
        for (const [x, y] of [
          [0, 0],
          [9999, -9999],
          [-9999, 9999],
        ] as const) {
          const placing = moved(picture, zoomed(picture, CENTERED, zoom), x, y);
          const cut = framedPixels(picture, placing, FRAME);
          for (const value of Object.values(cut)) expect(Number.isInteger(value)).toBe(true);
          expect(cut.width).toBeGreaterThan(0);
          expect(cut.width).toBe(cut.height);
          expect(Math.min(cut.originX, cut.originY)).toBeGreaterThanOrEqual(0);
          expect(cut.originX + cut.width).toBeLessThanOrEqual(picture.width);
          expect(cut.originY + cut.height).toBeLessThanOrEqual(picture.height);
        }
      }
    }
  });
});
