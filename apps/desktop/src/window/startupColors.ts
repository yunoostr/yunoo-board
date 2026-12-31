export interface StartupColors {
  readonly canvas: string;
  readonly panel: string;
  readonly text: string;
  readonly textMuted: string;
  readonly lineSelected: string;
}

/**
 * The standard colors of `apps/web/src/new-design.css`, for what shows before the app's own page:
 * the window, its title bar, and the connecting and recovery pages. A test compares the two.
 */
export const STARTUP_COLORS: { readonly light: StartupColors; readonly dark: StartupColors } = {
  light: {
    canvas: "#f3f3f3",
    panel: "#fdfdfd",
    text: "#1c1c1c",
    textMuted: "#666666",
    lineSelected: "#d6d6d6",
  },
  dark: {
    canvas: "#0e0e0e",
    panel: "#141414",
    text: "#e2e2e2",
    textMuted: "#9c9c9c",
    lineSelected: "#383838",
  },
};

export const startupColors = (shouldUseDarkColors: boolean): StartupColors =>
  shouldUseDarkColors ? STARTUP_COLORS.dark : STARTUP_COLORS.light;
