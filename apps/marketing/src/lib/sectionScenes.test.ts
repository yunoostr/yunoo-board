import { describe, expect, it } from "vite-plus/test";

import { reportedShares, visibleRatio } from "./sectionScenes";

describe("visibleRatio", () => {
  it("keeps the wanted share of a scene that fits the screen", () => {
    expect(visibleRatio(0.6, 500, 900)).toBe(0.6);
  });

  it("asks for less of a scene taller than the screen, which can never show it all", () => {
    expect(visibleRatio(0.6, 2000, 800)).toBeCloseTo(0.36);
  });
});

describe("reportedShares", () => {
  it("includes a share that a scene much taller than the screen can reach", () => {
    const shares = reportedShares([{ ratio: 0.45, height: 2600 }], 390);
    const mostVisible = 390 / 2600;
    expect(shares.some((share) => share > 0 && share <= mostVisible)).toBe(true);
  });
});
