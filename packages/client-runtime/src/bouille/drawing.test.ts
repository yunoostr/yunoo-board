import { describe, expect, it } from "vite-plus/test";

import {
  ACCESSORY_SHAPES,
  BADGE_CIRCLE,
  BADGE_COUNT,
  BADGE_CUTOUT,
  BADGE_SYMBOLS,
  badgeCount,
  SYMBOL_MIN_SIZE,
} from "./drawing.ts";

const inBadge = (x: number, y: number) =>
  Math.hypot(x - BADGE_CIRCLE.cx, y - BADGE_CIRCLE.cy) < BADGE_CIRCLE.r;

describe("bouille badge", () => {
  it("sits at the bottom right, cut out of the face by a 6-unit gap", () => {
    expect(BADGE_CIRCLE).toEqual({ cx: 79, cy: 79, r: 21 });
    expect(BADGE_CUTOUT.circle).toEqual({ cx: 79, cy: 79, r: 27 });
    expect(SYMBOL_MIN_SIZE).toBe(20);
  });

  it("stays inside the 100-unit box, which the native SVG on iOS and Android clips", () => {
    expect(BADGE_CIRCLE.cx + BADGE_CIRCLE.r).toBeLessThanOrEqual(100);
    expect(BADGE_CIRCLE.cy + BADGE_CIRCLE.r).toBeLessThanOrEqual(100);
  });

  it("draws every symbol and the count inside the badge", () => {
    for (const shape of Object.values(BADGE_SYMBOLS).flat()) {
      if (shape.tag === "circle") {
        expect(inBadge(shape.props.cx, shape.props.cy)).toBe(true);
      } else if (shape.tag === "path") {
        const numbers = shape.props.d.match(/-?[\d.]+/g)!.map(Number);
        for (let i = 0; i < numbers.length; i += 2) {
          expect(inBadge(numbers[i]!, numbers[i + 1]!)).toBe(true);
        }
      }
    }
    expect(inBadge(BADGE_COUNT.x, BADGE_COUNT.y - BADGE_COUNT.fontSize / 2)).toBe(true);
  });

  it("counts for a waiting or failed bot, 9+ above nine", () => {
    expect(badgeCount("waiting", 3)).toBe("3");
    expect(badgeCount("waiting", 12)).toBe("9+");
    expect(badgeCount("waiting", 0)).toBeNull();
    expect(badgeCount("waiting")).toBeNull();
    expect(badgeCount("working", 3)).toBeNull();
    expect(badgeCount("error", 2)).toBe("2");
    expect(badgeCount("error", 0)).toBeNull();
  });

  it("holds the magnifier on the left, clear of the badge", () => {
    expect(ACCESSORY_SHAPES.magnifier[0].props.d).toBe("M20 80 L8 92");
    expect(ACCESSORY_SHAPES.magnifier[1].props).toMatchObject({ cx: 27, cy: 73 });
  });
});
