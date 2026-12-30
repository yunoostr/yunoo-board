import { describe, expect, it } from "vite-plus/test";

import { readLength, readShare } from "./DesignFields";

describe("readLength", () => {
  it("reads what people type in any language, spaces and decimal comma included", () => {
    expect(["390", " 1 440 ", "1\u202f440", "12,5", "12.346"].map(readLength)).toEqual([
      390, 1440, 1440, 12.5, 12.35,
    ]);
  });

  it("refuses what is no length a frame can have", () => {
    expect(["", "wide", "0", "-20", "1e9", "Infinity", "1,000.5"].map(readLength)).toEqual(
      Array.from({ length: 7 }, () => null),
    );
  });
});

it("reads a share as people write it", () => {
  expect(["40 %", "40", "12,5%", "140", "-3", "all"].map(readShare)).toEqual([
    0.4,
    0.4,
    0.125,
    1,
    0,
    null,
  ]);
});
