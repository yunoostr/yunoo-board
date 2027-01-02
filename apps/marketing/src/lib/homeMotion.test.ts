import { describe, expect, it } from "vite-plus/test";

import { liftKeyframes, visibleRatio } from "./homeMotion";

describe("visibleRatio", () => {
  it("keeps the wanted share of a scene that fits the screen", () => {
    expect(visibleRatio(0.6, 500, 900)).toBe(0.6);
  });

  it("asks for less of a scene taller than the screen, which can never show it all", () => {
    expect(visibleRatio(0.6, 2000, 800)).toBeCloseTo(0.36);
  });
});

describe("liftKeyframes", () => {
  it.each([270, 346])("keeps the cable of %ipx attached to the folder", (length) => {
    const { folder, cable } = liftKeyframes(length);
    const moves = folder.map(({ transform }) => Number.parseFloat(String(transform).slice(11)));
    const lengths = cable.map(
      ({ transform }) => Number.parseFloat(String(transform).slice(7)) * length,
    );
    expect(lengths.map((value) => Math.round(value - length))).toEqual(moves);
  });
});
