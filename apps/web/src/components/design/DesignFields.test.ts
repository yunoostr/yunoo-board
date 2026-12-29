import { describe, expect, it } from "vite-plus/test";

import { readLength } from "./DesignFields";
import { frameBackground } from "./DesignFrame";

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

describe("frameBackground", () => {
  const solid = (order: string, color: string) => ({ order, kind: "solid", color });

  it("paints the fills in their order, the last one on top, without the hidden ones", () => {
    const fills = {
      top: solid("a2", "#ff0000"),
      hidden: { ...solid("a1", "#00ff00"), hidden: true },
      base: solid("a0", "#ffffff"),
    };
    const background = frameBackground(fills)!;
    expect(background.indexOf("#ff0000")).toBeLessThan(background.indexOf("#ffffff"));
    expect(background).not.toContain("#00ff00");
  });

  it("leaves out a fill of a kind it does not know, and stays empty without any", () => {
    expect(frameBackground({ odd: { order: "a0", kind: "later" } })).toBeUndefined();
    expect(frameBackground(undefined)).toBeUndefined();
  });
});
