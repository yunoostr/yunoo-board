import {
  DEFAULT_MOBILE_THEME_ID,
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeVariables,
} from "@yunoo/shared/mobileTheme";

/** The new design on Yunoo's own theme: neutral blacks, whites and greys, with no tint. */
const NEUTRAL = {
  light: {
    // The one background of a page, from its top edge to its bottom edge.
    "--color-nd-canvas": "#fdfdfd",
    // What a bot says, a field, a round icon.
    "--color-nd-bubble": "#f1f1f1",
    // What the user says, a button, a chosen segment.
    "--color-nd-fill": "#e2e2e2",
    "--color-nd-fill-text": "#1c1c1c",
    "--color-nd-fill-muted": "#646464",
    "--color-nd-sheet": "#ffffff",
    // The main button of a screen.
    "--color-nd-strong": "#1c1c1c",
    "--color-nd-strong-text": "#ffffff",
    "--color-nd-text": "#1c1c1c",
    "--color-nd-muted": "#6b6b6b",
    // Only on the canvas or a sheet; on a bubble, use the muted text.
    "--color-nd-faint": "#737373",
    "--color-nd-attention": "#e8a015",
    "--color-nd-positive": "#1a7f4b",
    "--color-nd-negative": "#c43c3c",
    "--color-nd-merged": "#7c4fe0",
    "--color-nd-line-added": "#e9f6ee",
    "--color-nd-line-removed": "#fbecec",
    // Over the page while a sheet is open, and over the page below while one slides away.
    "--color-nd-scrim": "rgba(0, 0, 0, 0.28)",
    "--color-nd-page-scrim": "rgba(0, 0, 0, 0.12)",
  },
  dark: {
    "--color-nd-canvas": "#0e0e0e",
    "--color-nd-bubble": "#1f1f1f",
    "--color-nd-fill": "#333333",
    "--color-nd-fill-text": "#ececec",
    "--color-nd-fill-muted": "#a6a6a6",
    "--color-nd-sheet": "#1c1c1c",
    "--color-nd-strong": "#ececec",
    "--color-nd-strong-text": "#141414",
    "--color-nd-text": "#ececec",
    "--color-nd-muted": "#9a9a9a",
    "--color-nd-faint": "#868686",
    "--color-nd-attention": "#f5b83d",
    "--color-nd-positive": "#4cc38a",
    "--color-nd-negative": "#e5686b",
    "--color-nd-merged": "#a78bfa",
    "--color-nd-line-added": "#15231b",
    "--color-nd-line-removed": "#281819",
    "--color-nd-scrim": "rgba(0, 0, 0, 0.6)",
    "--color-nd-page-scrim": "rgba(0, 0, 0, 0.45)",
  },
} as const;

type NewDesignColor = keyof (typeof NEUTRAL)["light"];
export type NewDesignColors = Readonly<Record<NewDesignColor, string>>;

/** How far each surface moves from the canvas toward the text, as in the neutral palette. */
const STEPS = {
  light: { bubble: 0.055, fill: 0.12, sheet: 0 },
  dark: { bubble: 0.077, fill: 0.167, sheet: 0.063 },
} as const;

/**
 * The colors of the new design for a theme. Another theme than Yunoo's keeps its own background,
 * text and main button: the surfaces between them are steps from one to the other.
 */
export function getNewDesignColors(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
  theme: MobileThemeVariables,
): NewDesignColors {
  const neutral = NEUTRAL[appearance];
  if (themeId === DEFAULT_MOBILE_THEME_ID) return neutral;

  const canvas = flattenThemeColor(theme["--color-screen"], "#000000");
  const text = flattenThemeColor(theme["--color-foreground"], canvas);
  const step = (amount: number) => flattenThemeColor(themeColorWithAlpha(text, amount), canvas);
  const bubble = step(STEPS[appearance].bubble);
  const fill = step(STEPS[appearance].fill);
  const sheet = step(STEPS[appearance].sheet);
  const muted = flattenThemeColor(theme["--color-foreground-muted"], canvas);
  const readable = (color: string) => themeColorWithContrast(color, [canvas, bubble, sheet]);
  const strong = flattenThemeColor(theme["--color-prominent-action"], canvas);
  return {
    ...neutral,
    "--color-nd-canvas": canvas,
    "--color-nd-bubble": bubble,
    "--color-nd-fill": fill,
    "--color-nd-fill-text": themeColorWithContrast(text, fill),
    "--color-nd-fill-muted": themeColorWithContrast(muted, fill),
    "--color-nd-sheet": sheet,
    "--color-nd-strong": strong,
    "--color-nd-strong-text": themeColorWithContrast(
      flattenThemeColor(theme["--color-prominent-action-foreground"], strong),
      strong,
    ),
    "--color-nd-text": text,
    "--color-nd-muted": readable(muted),
    "--color-nd-faint": themeColorWithContrast(step(0.55), [canvas, sheet]),
    "--color-nd-positive": readable(neutral["--color-nd-positive"]),
    "--color-nd-negative": readable(neutral["--color-nd-negative"]),
    "--color-nd-merged": readable(neutral["--color-nd-merged"]),
    "--color-nd-line-added": flattenThemeColor(
      themeColorWithAlpha(neutral["--color-nd-positive"], 0.12),
      canvas,
    ),
    "--color-nd-line-removed": flattenThemeColor(
      themeColorWithAlpha(neutral["--color-nd-negative"], 0.12),
      canvas,
    ),
  };
}
