import { describe, expect, it } from "vite-plus/test";

import { readableThemeColorOn } from "./themePalettes.ts";

describe("readableThemeColorOn", () => {
  it("leaves a readable color untouched", () => {
    expect(readableThemeColorOn("#18181c", "#ffffff", 4.55)).toBe("#18181c");
  });

  it("moves a dim color, hex or OKLCH", () => {
    expect(readableThemeColorOn("#cccccc", "#ffffff", 4.55)).not.toBe("#cccccc");
    expect(readableThemeColorOn("oklch(0.9 0.02 250)", "#ffffff", 4.55)).not.toBe(
      "oklch(0.9 0.02 250)",
    );
  });

  it("checks a color that carries alpha instead of letting it through", () => {
    expect(readableThemeColorOn("#cccccc80", "#ffffff", 4.55)).not.toBe("#cccccc80");
    expect(readableThemeColorOn("oklch(0.9 0.02 250 / 50%)", "#ffffff", 4.55)).not.toBe(
      "oklch(0.9 0.02 250 / 50%)",
    );
  });
});
