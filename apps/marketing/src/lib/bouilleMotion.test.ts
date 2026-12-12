import { describe, expect, it } from "vite-plus/test";

import { gaze } from "./bouilleMotion";

describe("gaze", () => {
  it("never reaches further than 5 units", () => {
    const { x, y } = gaze(10_000, 0);
    expect(Math.hypot(x, y)).toBeCloseTo(5);
  });

  it("stays centred when the pointer is on the bouille", () => {
    expect(gaze(0, 0)).toEqual({ x: 0, y: 0 });
  });
});
