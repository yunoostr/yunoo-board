import { expect, it } from "vite-plus/test";

import { readColor } from "./designColor";

it("reads a color as people write it", () => {
  expect(["#FA0", " ffaa00 ", "#ffaa0080", "red", "#ffaa", ""].map(readColor)).toEqual([
    "#ffaa00",
    "#ffaa00",
    "#ffaa0080",
    null,
    null,
    null,
  ]);
});
