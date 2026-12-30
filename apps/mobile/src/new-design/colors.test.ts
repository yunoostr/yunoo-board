import { MOBILE_THEME_IDS as THEME_IDS } from "@yunoo/shared/themePalettes";
import {
  getMobileThemeVariables,
  themeColorContrastRatio,
  type MobileThemeVariables,
} from "@yunoo/shared/mobileTheme";
import { describe, expect, it } from "vite-plus/test";

import { getNewDesignColors, type NewDesignColors } from "./colors";

const APPEARANCES = ["light", "dark"] as const;

/** Every text of the new design, with each surface it is written on. */
const TEXT_ON: ReadonlyArray<
  readonly [keyof NewDesignColors, ReadonlyArray<keyof NewDesignColors>]
> = [
  ["--color-nd-text", ["--color-nd-canvas", "--color-nd-bubble", "--color-nd-sheet"]],
  ["--color-nd-muted", ["--color-nd-canvas", "--color-nd-bubble", "--color-nd-sheet"]],
  ["--color-nd-faint", ["--color-nd-canvas", "--color-nd-sheet"]],
  ["--color-nd-fill-text", ["--color-nd-fill"]],
  ["--color-nd-fill-muted", ["--color-nd-fill"]],
  ["--color-nd-strong-text", ["--color-nd-strong"]],
  ["--color-nd-positive", ["--color-nd-canvas", "--color-nd-sheet"]],
  ["--color-nd-negative", ["--color-nd-canvas", "--color-nd-sheet"]],
  ["--color-nd-merged", ["--color-nd-canvas", "--color-nd-sheet"]],
];

function expectReadable(colors: NewDesignColors) {
  for (const [text, surfaces] of TEXT_ON) {
    for (const surface of surfaces) {
      expect(
        themeColorContrastRatio(colors[text], colors[surface]),
        `${text} on ${surface}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
}

describe.each(THEME_IDS)("the new design's colors on %s", (themeId) => {
  it.each(APPEARANCES)("are readable in %s", (appearance) => {
    expectReadable(
      getNewDesignColors(themeId, appearance, getMobileThemeVariables(themeId, appearance)),
    );
  });
});

it("keeps another theme's own background and main button", () => {
  const theme = getMobileThemeVariables("ocean", "dark");
  const colors = getNewDesignColors("ocean", "dark", theme);
  expect(colors["--color-nd-canvas"]).toBe(theme["--color-screen"]);
  expect(colors["--color-nd-strong"]).toBe(theme["--color-prominent-action"]);
});

it("reads the system's colors, which carry an alpha byte", () => {
  const theme: MobileThemeVariables = {
    ...getMobileThemeVariables("yunoo", "dark"),
    "--color-screen": "#141218FF",
    "--color-foreground": "#E6E0E9FF",
    "--color-foreground-muted": "#CAC4D0FF",
    "--color-prominent-action": "#D0BCFFFF",
    "--color-prominent-action-foreground": "#381E72FF",
  };
  const colors = getNewDesignColors("material-you", "dark", theme);
  expect(colors["--color-nd-canvas"]).toBe("#141218");
  expectReadable(colors);
});
