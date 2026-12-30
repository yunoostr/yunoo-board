import { describe, expect, it } from "vite-plus/test";

import "~/index.css";

import { getStandardThemeColors, themeColorToHex, type ThemeColorRole } from "./themePalette";

// The standard theme as index.css paints it. Sidebar roles are read inside the sidebar.
const ROOT_VARIABLES: Partial<Record<ThemeColorRole, string>> = {
  canvas: "--background",
  chrome: "--app-chrome-background",
  toolbar: "--toolbar-background",
  toolbarForeground: "--toolbar-foreground",
  toolbarBorder: "--toolbar-border",
  toolbarControl: "--toolbar-control",
  toolbarControlForeground: "--toolbar-control-foreground",
  toolbarControlHover: "--toolbar-control-hover",
  surface: "--card",
  surfaceRaised: "--surface-raised",
  surfaceOverlay: "--popover",
  text: "--foreground",
  textMuted: "--muted-foreground",
  border: "--border",
  input: "--input",
  focus: "--ring",
  accent: "--primary",
  secondary: "--secondary",
  secondaryForeground: "--secondary-foreground",
  muted: "--muted",
  mutedForeground: "--muted-foreground",
  placeholder: "--placeholder",
  secondaryLabel: "--secondary-label",
  iconMuted: "--icon-muted",
  errorForeground: "--error-foreground",
  warningForeground: "--warning-foreground",
  update: "--update",
  updateForeground: "--update-foreground",
  accentSurface: "--accent",
  accentSurfaceForeground: "--accent-foreground",
  messageSurface: "--message-surface",
  messageForeground: "--message-foreground",
  messageAction: "--message-action",
  messageActionForeground: "--message-action-foreground",
  messageActionHover: "--message-action-hover",
  codeBackground: "--code-background",
  codeForeground: "--code-foreground",
  terminalBackground: "--terminal-background",
  terminalForeground: "--terminal-foreground",
};
const SIDEBAR_VARIABLES: Partial<Record<ThemeColorRole, string>> = {
  sidebar: "--sidebar",
  sidebarForeground: "--sidebar-foreground",
  sidebarMutedForeground: "--sidebar-muted-foreground",
  sidebarControlSurface: "--sidebar-control-surface",
  sidebarRowHover: "--sidebar-row-hover",
  sidebarRowActive: "--sidebar-row-active",
  sidebarRowSelected: "--sidebar-row-selected",
  sidebarBorder: "--sidebar-border",
};

type Rgb = readonly [number, number, number];

const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;

/** The pixel a CSS color paints over `base`, so translucent tokens compare as they look. */
function paint(color: string, base: string): Rgb {
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = base;
  context.fillRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

function resolve(scope: HTMLElement, variable: string): string {
  const probe = document.createElement("div");
  probe.style.backgroundColor = `var(${variable})`;
  scope.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
}

const hex = ([r, g, b]: Rgb) =>
  `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;

function luminance([r, g, b]: Rgb): number {
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

const contrast = (first: Rgb, second: Rgb) => {
  const [lighter, darker] = [luminance(first), luminance(second)].toSorted((a, b) => b - a);
  return (lighter! + 0.05) / (darker! + 0.05);
};

describe("standard theme", () => {
  it.each(["light", "dark"] as const)(
    "paints in %s the colors themePalette.ts gives for it",
    (mode) => {
      document.documentElement.classList.toggle("dark", mode === "dark");
      const sidebar = document.createElement("div");
      sidebar.dataset.appSidebar = "";
      document.body.append(sidebar);
      try {
        const colors = getStandardThemeColors(mode);
        const page = resolve(document.documentElement, "--background");
        const sidebarColor = resolve(sidebar, "--sidebar");
        const mismatches = [
          ...Object.entries(ROOT_VARIABLES).map(([role, variable]) => ({
            role,
            painted: paint(resolve(document.documentElement, variable), page),
          })),
          ...Object.entries(SIDEBAR_VARIABLES).map(([role, variable]) => ({
            role,
            painted: paint(resolve(sidebar, variable), sidebarColor),
          })),
        ]
          .map(({ role, painted }) => ({
            role,
            painted: hex(painted),
            expected: themeColorToHex(colors[role as ThemeColorRole])!.slice(0, 7),
          }))
          .filter(({ painted, expected }) =>
            [1, 3, 5].some(
              (index) =>
                Math.abs(
                  Number.parseInt(painted.slice(index, index + 2), 16) -
                    Number.parseInt(expected.slice(index, index + 2), 16),
                ) > 2,
            ),
          );
        expect(mismatches).toEqual([]);

        // Status words such as "Done" and "For you" sit on the sidebar's rows and controls.
        const surfaces = ["--sidebar", "--sidebar-row-hover", "--sidebar-control-surface"].map(
          (variable) => paint(resolve(sidebar, variable), sidebarColor),
        );
        for (const variable of ["--success-foreground", "--warning-foreground"]) {
          const text = paint(resolve(sidebar, variable), sidebarColor);
          for (const surface of surfaces) {
            expect(contrast(text, surface)).toBeGreaterThanOrEqual(4.5);
          }
        }
      } finally {
        sidebar.remove();
        document.documentElement.classList.remove("dark");
      }
    },
  );
});

describe("new design", () => {
  const root = document.documentElement;

  /** Turns the new design on, and puts the page back when the test ends. */
  function newDesign(): Disposable {
    root.toggleAttribute("data-new-design", true);
    return {
      [Symbol.dispose]: () => {
        root.removeAttribute("data-new-design");
        root.removeAttribute("data-theme-id");
        root.style.removeProperty("--app-theme-canvas");
        root.classList.remove("dark");
      },
    };
  }

  it.each(["light", "dark"] as const)("keeps the app's text readable in %s", (mode) => {
    using _ = newDesign();
    root.classList.toggle("dark", mode === "dark");
    const color = (variable: string) => paint(resolve(root, variable), "#fff");
    const texts = ["--foreground", "--muted-foreground", "--placeholder", "--success-foreground"];
    const surfaces = ["--nd-canvas", "--nd-panel", "--nd-raised", "--nd-selected-in-panel"];
    for (const text of texts) {
      for (const surface of surfaces) {
        const ratio = contrast(color(text), color(surface));
        expect(ratio, `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("takes the colors of a chosen theme", () => {
    using _ = newDesign();
    root.dataset.themeId = "imported";
    root.style.setProperty("--app-theme-canvas", "rgb(10, 20, 30)");
    expect(resolve(root, "--background")).toBe("rgb(10, 20, 30)");
    expect(resolve(root, "--nd-panel")).toBe("rgb(10, 20, 30)");
  });
});
