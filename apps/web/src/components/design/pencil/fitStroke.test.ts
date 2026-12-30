import { curveAt, designCurves, type DesignPath } from "@yunoo/shared/designPath";
import { describe, expect, it } from "vite-plus/test";

import type { DesignPoint } from "../designView";
import { fitStroke } from "./fitStroke";

const along = (path: DesignPath) =>
  path
    .flatMap(designCurves)
    .flatMap((curve) => Array.from({ length: 401 }, (_, step) => curveAt(curve, step / 400)));
/** How far the farthest of `points` is from the path. */
const farthest = (points: ReadonlyArray<DesignPoint>, path: DesignPath) => {
  const spots = along(path);
  return Math.max(
    ...points.map(({ x, y }) => Math.min(...spots.map((at) => Math.hypot(at.x - x, at.y - y)))),
  );
};
/** How far the path goes at most from the straight lines between `points`. */
const strays = (points: ReadonlyArray<DesignPoint>, path: DesignPath) => {
  const lines = points.slice(1).map((to, index) => ({ from: points[index]!, to }));
  const off = (at: DesignPoint) =>
    Math.min(
      ...lines.map(({ from, to }) => {
        const [x, y] = [to.x - from.x, to.y - from.y];
        const share = ((at.x - from.x) * x + (at.y - from.y) * y) / (x * x + y * y || 1);
        const near = Math.min(1, Math.max(0, share));
        return Math.hypot(at.x - from.x - x * near, at.y - from.y - y * near);
      }),
    );
  const spots = path
    .flatMap(designCurves)
    .flatMap((curve) => Array.from({ length: 41 }, (_, step) => curveAt(curve, step / 40)));
  return Math.max(...spots.map(off));
};
const drawn = (count: number, at: (share: number) => DesignPoint) =>
  Array.from({ length: count }, (_, index) => at(index / (count - 1)));
const wave = (share: number) => ({ x: 400 * share, y: 60 * Math.sin(share * 4 * Math.PI) });

describe("a pencil stroke", () => {
  it("stays near a hand that shakes, with few points", () => {
    let seed = 7;
    const shake = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 1.2;
    const points = drawn(400, wave).map(({ x, y }) => ({ x: x + shake(), y: y + shake() }));
    const path = fitStroke(points, 1.2);
    expect(farthest(points, path)).toBeLessThan(1.8);
    expect(path[0]!.points.length).toBeLessThan(24);
  });

  it("goes through the few points of a fast gesture", () => {
    const points = drawn(12, wave);
    expect(farthest(points, fitStroke(points, 1.2))).toBeLessThan(1.4);
  });

  it("goes nowhere the hand did not, however fast it was", () => {
    const quick = [
      { x: 0, y: 0 },
      { x: 1, y: -32 },
      { x: 3, y: -59 },
      { x: 3, y: -78 },
      { x: 2, y: -107 },
      { x: 2, y: -116 },
    ];
    expect(strays(quick, fitStroke(quick, 1.2))).toBeLessThan(3);
    let seed = 7;
    const some = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let stroke = 0; stroke < 300; stroke++) {
      let [angle, bend] = [some() * 7, 0];
      const speed = 4 + some() * 40;
      const points = [{ x: 0, y: 0 }];
      for (let left = 4 + some() * 40; left > 0; left--) {
        bend = (bend + (some() - 0.5) / 2) * 0.85;
        // A sharp turn now and then.
        angle += bend + (some() < 0.05 ? (some() - 0.5) * 5 : 0);
        const [last, length] = [points.at(-1)!, speed * (0.4 + some())];
        points.push({
          x: Math.round(last.x + length * Math.cos(angle)),
          y: Math.round(last.y + length * Math.sin(angle)),
        });
      }
      const path = fitStroke(points, 1.2);
      expect(strays(points, path)).toBeLessThan(3);
      expect(farthest(points, path)).toBeLessThan(3);
    }
  });

  it("keeps a sharp turn sharp", () => {
    const zigzag = [
      ...drawn(20, (share) => ({ x: 50 * share, y: 100 * share })),
      ...drawn(20, (share) => ({ x: 50 + 50 * share, y: 100 - 100 * share })),
    ];
    const path = fitStroke(zigzag, 1);
    const tip = path[0]!.points.find(({ x, y }) => Math.hypot(x - 50, y - 100) < 1);
    expect(tip).toBeDefined();
    expect(path[0]!.points.length).toBeLessThanOrEqual(5);
    expect(farthest(zigzag, path)).toBeLessThan(1.2);
  });

  it("starts and ends where the hand did", () => {
    const points = drawn(50, (share) => ({ x: 10 + 80 * share ** 2, y: 5 + 30 * share }));
    const [line] = fitStroke(points, 2);
    expect(line!.points[0]).toMatchObject({ x: 10, y: 5 });
    expect(line!.points.at(-1)).toMatchObject({ x: 90, y: 35 });
  });

  it("makes a dot of a click, and a short line of a short one", () => {
    expect(fitStroke([{ x: 3, y: 4 }], 1)[0]!.points).toHaveLength(2);
    expect(
      fitStroke(
        [
          { x: 0, y: 0 },
          { x: 5, y: 0 },
        ],
        1,
      )[0]!.points,
    ).toHaveLength(2);
    expect(fitStroke([], 1)).toEqual([]);
  });

  it("can be written however long the hand draws", () => {
    const path = fitStroke(
      drawn(20_000, (share) => ({
        x: 500 * Math.sin(share * 900) + 3000 * share,
        y: 500 * Math.cos(share * 700),
      })),
      0.6,
    );
    expect(path[0]!.points.length).toBeLessThanOrEqual(2_500);
  });
});
