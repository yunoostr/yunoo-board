import { describe, expect, it } from "vite-plus/test";

import {
  drawnRect,
  fitted,
  MAX_ZOOM,
  newFramePlace,
  pointAt,
  revealed,
  visibleRect,
  zoomedAt,
} from "./designView";

const size = { width: 1000, height: 600 };

describe("zoomedAt", () => {
  it("leaves the point under the pointer where it is", () => {
    const camera = { x: 120, y: -40, zoom: 0.3 };
    const at = { x: -210, y: 95 };
    const under = pointAt(camera, at);
    const after = pointAt(zoomedAt(camera, 2.7, at), at);
    expect(after.x).toBeCloseTo(under.x, 6);
    expect(after.y).toBeCloseTo(under.y, 6);
  });

  it("stops at the largest zoom without sliding", () => {
    const camera = { x: 5, y: 5, zoom: MAX_ZOOM };
    expect(zoomedAt(camera, 500, { x: 300, y: 200 })).toEqual(camera);
  });
});

describe("fitted", () => {
  it("shows all of a wide page and never enlarges a small one", () => {
    const wide = { x: -300, y: 10, width: 9000, height: 400 };
    const seen = visibleRect(fitted(wide, size), size);
    expect(seen.x).toBeLessThan(wide.x);
    expect(seen.x + seen.width).toBeGreaterThan(wide.x + wide.width);
    expect(fitted({ x: 0, y: 0, width: 10, height: 10 }, size).zoom).toBe(1);
  });
});

describe("revealed", () => {
  it("moves only when the frame is not all in view", () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    expect(revealed(camera, { x: -50, y: -50, width: 100, height: 100 }, size)).toBe(camera);
    expect(revealed(camera, { x: 2000, y: 0, width: 100, height: 100 }, size)).toEqual({
      x: 2050,
      y: 50,
      zoom: 1,
    });
  });
});

describe("drawnRect", () => {
  it("draws the same frame whichever corner it starts from", () => {
    const rect = { x: 10, y: 20, width: 90, height: 30 };
    expect(drawnRect({ x: 10.2, y: 19.8 }, { x: 100, y: 50 }, false)).toEqual(rect);
    expect(drawnRect({ x: 100, y: 50 }, { x: 10, y: 20 }, false)).toEqual(rect);
    expect(drawnRect({ x: 100, y: 50 }, { x: 10, y: 20 }, true)).toEqual({
      x: 10,
      y: -40,
      width: 90,
      height: 90,
    });
  });
});

describe("newFramePlace", () => {
  it("never covers a frame that is there", () => {
    const frames = [
      { x: 0, y: 0, width: 1440, height: 900 },
      { x: 100, y: 1200, width: 300, height: 300 },
    ];
    const place = newFramePlace(frames, { width: 390, height: 844 }, { x: 0, y: 0 });
    expect(place).toEqual({ x: 1520, y: 0, width: 390, height: 844 });
  });
});
