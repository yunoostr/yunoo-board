import { describe, expect, it } from "vite-plus/test";

import { canWait, reportedShares, visibleRatio } from "./sectionScenes";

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

describe("canWait", () => {
  const report = (top: number, height: number, intersectionRatio: number) => ({
    isIntersecting: intersectionRatio > 0,
    intersectionRatio,
    boundingClientRect: { top, height },
  });
  const heading = { heading: true, ratio: 0 } as const;

  it("lets a scene still below the screen wait for its turn", () => {
    expect(canWait(heading, report(900, 30, 0), 800)).toBe(true);
    expect(canWait({ ratio: 0.6 }, report(790, 400, 0.02), 800)).toBe(true);
  });

  // With a folding address bar, the observer can see lower than `innerHeight`. It would not report
  // again what it already sees, and the heading would stay hidden.
  it("keeps a heading that the observer already sees", () => {
    expect(canWait(heading, report(820, 30, 1), 800)).toBe(false);
  });

  it("keeps a small scene that already shows enough at the bottom of the screen", () => {
    expect(canWait({ ratio: 0.6 }, report(745, 50, 1), 800)).toBe(false);
  });
});
