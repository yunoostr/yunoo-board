import { describe, expect, it } from "vite-plus/test";

import { pressSelection } from "./usageSelection";

const ALL = ["claude", "codex", "cursor"];

describe("pressSelection", () => {
  it("keeps only the pressed one when everything was selected", () => {
    expect(pressSelection(null, "codex", ALL)).toEqual(new Set(["codex"]));
  });

  it("adds, then removes", () => {
    const two = pressSelection(new Set(["codex"]), "claude", ALL);
    expect(two).toEqual(new Set(["claude", "codex"]));
    expect(pressSelection(two, "codex", ALL)).toEqual(new Set(["claude"]));
  });

  it("goes back to everything when nothing is left or everything is pressed", () => {
    expect(pressSelection(new Set(["codex"]), "codex", ALL)).toBeNull();
    expect(pressSelection(new Set(["codex", "claude"]), "cursor", ALL)).toBeNull();
    expect(pressSelection(null, "codex", ["codex"])).toBeNull();
  });
});
