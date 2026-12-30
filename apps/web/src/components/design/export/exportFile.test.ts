import { describe, expect, it } from "vite-plus/test";

import { exportFileNames, fitsImage, largestScale } from "./exportFile";

describe("how large an image may be", () => {
  it.each([
    ["a phone screen", { width: 393, height: 852 }, 4],
    ["a wide board", { width: 5000, height: 1000 }, 3],
    ["a large page", { width: 6000, height: 4000 }, 1],
    ["more than any image", { width: 20_000, height: 10 }, null],
  ] as const)("%s", (_, size, largest) => {
    expect(largestScale(size)).toBe(largest);
    if (largest !== null) expect(fitsImage(size, largest)).toBe(true);
  });
});

describe("the name of a file", () => {
  it.each([
    ["Home", "png", 1, "Home.png"],
    ["Home", "png", 3, "Home@3x.png"],
    ["Home", "svg", 3, "Home.svg"],
    ["../a\\b: c?", "svg", 1, "a b c.svg"],
    [`x\u{202e}gnp`, "svg", 1, "x gnp.svg"],
    ["...", "svg", 1, "Frame.svg"],
    [null, "png", 2, "Frame@2x.png"],
    ["Home", "pdf", 4, "Home.pdf"],
    ["é".repeat(300), "svg", 1, `${"é".repeat(80)}.svg`],
  ] as const)("of %j as %s at %d is %s", (name, format, scale, file) => {
    expect(exportFileNames([{ name, kind: "Frame" }], format, scale)).toEqual([file]);
  });

  it("is another one for each file made at the same time", () => {
    const names = ["Card", "card", null, "Card 2", null, "Card"];
    const elements = names.map((name) => ({ name, kind: "Frame" }));
    expect(exportFileNames(elements, "png", 2)).toEqual([
      "Card@2x.png",
      "card 2@2x.png",
      "Frame@2x.png",
      "Card 2 2@2x.png",
      "Frame 2@2x.png",
      "Card 3@2x.png",
    ]);
  });
});
