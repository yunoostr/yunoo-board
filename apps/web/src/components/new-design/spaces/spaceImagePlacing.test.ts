import { describe, expect, it } from "vite-plus/test";

import { CENTERED, FRAME, framed, MAX_ZOOM, moved, shownSize, zoomed } from "./spaceImagePlacing";

const PICTURES = {
  square: { width: 640, height: 640 },
  wide: { width: 3000, height: 500 },
  tall: { width: 401, height: 1799 },
  tiny: { width: 3, height: 7 },
};

describe("placing a space's image", () => {
  it.each(Object.entries(PICTURES))("never leaves an empty side in the frame: %s", (_, picture) => {
    const steps = [
      [0, 0],
      [9999, -9999],
      [-9999, 9999],
      [37.5, 12.25],
    ] as const;
    for (const zoom of [0.1, 1, 1.37, MAX_ZOOM, 50]) {
      for (const [x, y] of steps) {
        // Moved while large, then made small: the side must come back to the frame.
        const placing = zoomed(
          picture,
          moved(picture, zoomed(picture, CENTERED, MAX_ZOOM), x, y),
          zoom,
        );
        const shown = shownSize(picture, placing.zoom);
        expect(shown.width / 2 - Math.abs(placing.x)).toBeGreaterThanOrEqual(FRAME / 2 - 1e-6);
        expect(shown.height / 2 - Math.abs(placing.y)).toBeGreaterThanOrEqual(FRAME / 2 - 1e-6);

        const kept = framed(picture, placing);
        expect(kept.x).toBeGreaterThanOrEqual(0);
        expect(kept.y).toBeGreaterThanOrEqual(0);
        expect(kept.x + kept.edge).toBeLessThanOrEqual(picture.width + 1e-6);
        expect(kept.y + kept.edge).toBeLessThanOrEqual(picture.height + 1e-6);
        expect(kept.edge).toBeCloseTo(Math.min(picture.width, picture.height) / placing.zoom);
      }
    }
  });

  it("keeps what is under the frame: the picture moved right shows more of its left", () => {
    // 3000 × 500 fills the frame at 224 / 500, so 224 px on screen are 500 of the picture.
    expect(framed(PICTURES.wide, CENTERED)).toEqual({ x: 1250, y: 0, edge: 500 });
    const right = framed(PICTURES.wide, moved(PICTURES.wide, CENTERED, FRAME, 0));
    expect(right.x).toBeCloseTo(750);
    expect(framed(PICTURES.wide, moved(PICTURES.wide, CENTERED, 9999, 0)).x).toBeCloseTo(0);
  });

  it("grows around the middle of the frame", () => {
    const placing = moved(PICTURES.wide, CENTERED, 100, 0);
    const middle = ({ x, edge }: { x: number; edge: number }) => x + edge / 2;
    expect(middle(framed(PICTURES.wide, zoomed(PICTURES.wide, placing, 2)))).toBeCloseTo(
      middle(framed(PICTURES.wide, placing)),
    );
  });
});
