import { describe, expect, it } from "vite-plus/test";

import { type ExportPaper, fitsPdf, paperOf, sheetOf } from "./paper";

const round = ({ width, height }: { width: number; height: number }) => [
  Math.round(width * 100) / 100,
  Math.round(height * 100) / 100,
];

describe("the sheet of a PDF", () => {
  it.each([
    ["a poster frame", 1123, 1587, "a3", [841.89, 1190.55]],
    ["a sheet on its side", 1123, 794, "a4", [841.89, 595.28]],
    ["a business card", 321, 208, "own", [240.75, 156]],
    ["a phone", 390, 844, "own", [292.5, 633]],
  ] as const)("of %s", (_, width, height, paper, page) => {
    const size = { width, height };
    expect(paperOf(size)).toBe(paper);
    const sheet = sheetOf(size, paper);
    expect(round(sheet.page)).toEqual(page);
    // To the edge: no line of paper beside a frame that was made for it.
    expect(sheet.x).toBeLessThanOrEqual(0);
    expect(sheet.y).toBeLessThanOrEqual(0);
  });

  it.each([
    ["a4", 100, 100],
    ["letter", 3000, 200],
  ] as ReadonlyArray<[ExportPaper, number, number]>)(
    "%s holds all of a drawing of %d by %d, in the middle",
    (paper, width, height) => {
      const { page, scale, x, y } = sheetOf({ width, height }, paper);
      expect(2 * x + width * scale).toBeCloseTo(page.width);
      expect(2 * y + height * scale).toBeCloseTo(page.height);
      expect(Math.min(x, y)).toBeCloseTo(0);
    },
  );

  it("may be too large for a reader, and a paper never is", () => {
    const size = { width: 30_000, height: 100 };
    expect(fitsPdf(sheetOf(size, "own"))).toBe(false);
    expect(fitsPdf(sheetOf(size, "a4"))).toBe(true);
  });
});
