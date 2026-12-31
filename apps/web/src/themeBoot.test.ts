// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import { describe, expect, it, vi } from "vite-plus/test";

import indexHtml from "../index.html?raw";
import manifest from "../public/manifest.webmanifest?raw";
import {
  CUSTOM_THEMES_STORAGE_KEY,
  getThemeColorsForMode,
  invalidateCustomThemes,
  isKnownThemePreference,
  resolveThemeAppearance,
  YUNOO_CHAT_THEME,
  EMBER_THEME,
  GROVE_THEME,
  IRIS_THEME,
  OCEAN_THEME,
  THEME_APPEARANCE_MODE_STORAGE_KEY,
  THEME_FOLLOW_SYSTEM_STORAGE_KEY,
  toCanonicalThemeColor,
} from "./themePalette";

const THEME_STORAGE_KEY = "yunoo:theme";
// Read from disk: the test runner empties a stylesheet it is asked to import.
const newDesignCss = NodeFS.readFileSync(new URL("./new-design.css", import.meta.url), "utf8");

const bootScript = (() => {
  const match = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
  if (!match?.[1]) throw new Error("Could not find the inline boot script in index.html");
  return match[1];
})();

type BootResult = {
  isDark: boolean;
  themeId: string | undefined;
  backgroundColor: string;
  bootVariables: Record<string, string>;
  metaContent: string | null;
};

function runBootScript(options: {
  storage?: Record<string, string>;
  storageThrows?: boolean;
  prefersDark: boolean;
}): BootResult {
  const classes = new Set<string>();
  const bootVariables: Record<string, string> = {};
  const meta = {
    content: null as string | null,
    setAttribute(_name: string, value: string) {
      this.content = value;
    },
  };
  const documentElement = {
    dataset: {} as Record<string, string | undefined>,
    classList: {
      add: (name: string) => void classes.add(name),
      remove: (name: string) => void classes.delete(name),
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !classes.has(name);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
    },
    style: {
      backgroundColor: "",
      setProperty: (name: string, value: string) => {
        bootVariables[name] = value;
      },
    },
  };
  const fakeDocument = {
    documentElement,
    querySelectorAll: (selector: string) => (selector === 'meta[name="theme-color"]' ? [meta] : []),
  };
  const fakeWindow = {
    localStorage: {
      get length() {
        if (options.storageThrows) throw new Error("storage blocked");
        return Object.keys(options.storage ?? {}).length;
      },
      key: (index: number) => Object.keys(options.storage ?? {})[index] ?? null,
      getItem: (key: string): string | null => {
        if (options.storageThrows) throw new Error("storage blocked");
        return options.storage?.[key] ?? null;
      },
      setItem: (key: string, value: string) => {
        if (options.storage) options.storage[key] = value;
      },
      removeItem: (key: string) => {
        if (options.storage) delete options.storage[key];
      },
    },
    matchMedia: () => ({ matches: options.prefersDark }),
  };

  const fakeCss = {
    supports: (property: string, value: string) =>
      property === "color" && toCanonicalThemeColor(value) !== null,
  };

  new Function("window", "document", "CSS", bootScript)(fakeWindow, fakeDocument, fakeCss);

  return {
    isDark: classes.has("dark"),
    themeId: documentElement.dataset.themeId,
    backgroundColor: documentElement.style.backgroundColor,
    bootVariables,
    metaContent: meta.content,
  };
}

function runtimeResolvedAppearance(
  storage: Record<string, string>,
  prefersDark: boolean,
): "light" | "dark" {
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => storage[key] ?? null },
    matchMedia: () => ({ matches: prefersDark }),
  });
  invalidateCustomThemes();
  try {
    const raw = storage[THEME_STORAGE_KEY] ?? null;
    const theme = raw !== null && isKnownThemePreference(raw) ? raw : "system";
    const followRaw = storage[THEME_FOLLOW_SYSTEM_STORAGE_KEY] ?? null;
    const appearanceRaw = storage[THEME_APPEARANCE_MODE_STORAGE_KEY] ?? null;
    const appearanceMode =
      appearanceRaw === "light" || appearanceRaw === "dark" || appearanceRaw === "system"
        ? appearanceRaw
        : followRaw === "true"
          ? "system"
          : followRaw === "false"
            ? null
            : theme === "system"
              ? "system"
              : null;
    const followSystem = appearanceMode === "system";
    return resolveThemeAppearance(theme, prefersDark, followSystem, appearanceMode ?? undefined);
  } finally {
    vi.unstubAllGlobals();
    invalidateCustomThemes();
  }
}

const ROSEWOOD_DUAL = {
  id: "rosewood",
  label: "Rosewood",
  appearance: "light",
  colors: { canvas: "#f8fbff", text: "#10243d", accent: "#5b6cff" },
  variants: { dark: { canvas: "#101827", text: "#eef5ff", accent: "#7c93ff" } },
};
const CHARCOAL_DARK_ONLY = {
  id: "charcoal",
  label: "Charcoal",
  appearance: "dark",
  colors: { canvas: "#1c1210", text: "#ffe8d9", accent: "#ff7a45" },
};

describe("index.html boot script", () => {
  const parityCases: ReadonlyArray<{
    name: string;
    storage: Record<string, string>;
    prefersDark: boolean;
  }> = [
    { name: "no stored preference on a dark OS", storage: {}, prefersDark: true },
    {
      name: "the chat theme follows a dark OS",
      storage: { [THEME_STORAGE_KEY]: "yunoo-chat", [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "true" },
      prefersDark: true,
    },
    {
      name: "an explicit global dark mode applies to the chat theme",
      storage: {
        [THEME_STORAGE_KEY]: "yunoo-chat",
        [THEME_APPEARANCE_MODE_STORAGE_KEY]: "dark",
        [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "false",
      },
      prefersDark: false,
    },
    {
      name: "a dual-mode custom theme follows the OS",
      storage: {
        [THEME_STORAGE_KEY]: "rosewood",
        [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "true",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([ROSEWOOD_DUAL]),
      },
      prefersDark: true,
    },
    {
      name: "a dark-only custom theme stays dark on a light OS",
      storage: {
        [THEME_STORAGE_KEY]: "charcoal",
        [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "true",
        [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([CHARCOAL_DARK_ONLY]),
      },
      prefersDark: false,
    },
    {
      name: "follow-system off keeps an explicit light preference on a dark OS",
      storage: { [THEME_STORAGE_KEY]: "light", [THEME_FOLLOW_SYSTEM_STORAGE_KEY]: "false" },
      prefersDark: true,
    },
    {
      name: "a bare dark preference stays dark on a light OS",
      storage: { [THEME_STORAGE_KEY]: "dark" },
      prefersDark: false,
    },
  ];

  it.each(parityCases)("matches the runtime appearance: $name", ({ storage, prefersDark }) => {
    const boot = runBootScript({ storage, prefersDark });
    expect(boot.isDark).toBe(runtimeResolvedAppearance(storage, prefersDark) === "dark");
  });

  it("keeps every built-in boot splash in sync with the real palettes", () => {
    for (const theme of [YUNOO_CHAT_THEME, GROVE_THEME, OCEAN_THEME, EMBER_THEME, IRIS_THEME]) {
      expect(theme.appearance).toBe("light");
      for (const mode of ["light", "dark"] as const) {
        const colors = getThemeColorsForMode(theme, mode);
        expect(colors).not.toBeNull();
        const boot = runBootScript({
          storage: {
            [THEME_STORAGE_KEY]: theme.id,
            [THEME_APPEARANCE_MODE_STORAGE_KEY]: mode,
          },
          prefersDark: mode === "dark",
        });
        expect(boot.themeId).toBe(theme.id);
        expect(boot.isDark).toBe(mode === "dark");
        expect(boot.bootVariables["--boot-background"]).toBe(colors!.sidebar);
        expect(boot.bootVariables["--boot-foreground"]).toBe(colors!.sidebarForeground);
        expect(boot.backgroundColor).toBe(colors!.sidebar);
        expect(boot.metaContent).toBe(colors!.sidebar);
      }
    }
  });

  describe("with an imported theme", () => {
    const LIGHT_WITH_DARK_BAR = {
      appearance: "light",
      colors: {
        canvas: "#fafafa",
        text: "#202020",
        sidebar: "#101827",
        sidebarForeground: "#eef5ff",
      },
    };
    const DARK_WITH_LIGHT_BAR = {
      appearance: "dark",
      colors: {
        canvas: "#101010",
        text: "#eeeeee",
        sidebar: "#f0ebe4",
        sidebarForeground: "#2b2118",
      },
    };
    const bootImported = (theme: { appearance: string; colors: Record<string, string> }) =>
      runBootScript({
        storage: {
          [THEME_STORAGE_KEY]: "mixed",
          [CUSTOM_THEMES_STORAGE_KEY]: JSON.stringify([{ id: "mixed", label: "Mixed", ...theme }]),
        },
        prefersDark: false,
      });

    it.each([
      ["a light theme with a dark sidebar", LIGHT_WITH_DARK_BAR],
      ["a dark theme with a light sidebar", DARK_WITH_LIGHT_BAR],
    ])("loads in the sidebar's color and its text for %s", (_, theme) => {
      const boot = bootImported(theme);
      expect(boot.bootVariables).toEqual({
        "--boot-background": theme.colors.sidebar,
        "--boot-foreground": theme.colors.sidebarForeground,
      });
      expect(boot.backgroundColor).toBe(theme.colors.sidebar);
      expect(boot.metaContent).toBe(theme.colors.sidebar);
    });

    it.each(["sidebar", "sidebarForeground"])(
      "falls back to a matching pair when %s is missing or invalid",
      (role) => {
        for (const theme of [LIGHT_WITH_DARK_BAR, DARK_WITH_LIGHT_BAR]) {
          const defaults = getThemeColorsForMode(
            YUNOO_CHAT_THEME,
            theme.appearance === "dark" ? "dark" : "light",
          )!;
          const { [role]: _, ...missing } = theme.colors as Record<string, string>;
          for (const colors of [missing, { ...missing, [role]: "not a color" }]) {
            const boot = bootImported({ ...theme, colors });
            expect(boot.bootVariables).toEqual({
              "--boot-background": defaults.sidebar,
              "--boot-foreground": defaults.sidebarForeground,
            });
            expect(boot.backgroundColor).toBe(defaults.sidebar);
          }
        }
      },
    );
  });

  describe("without a theme", () => {
    // Each standard color is written twice in new-design.css: light, then dark.
    const written = (source: string, name: string) =>
      [...source.matchAll(new RegExp(`^ +--${name}: (#[0-9a-f]{6});`, "gm"))].map(([, hex]) => hex);
    const [lightCanvas, darkCanvas] = written(newDesignCss, "nd-canvas");

    it("styles the loading and error screens in the new design's colors", () => {
      expect(lightCanvas).toBeDefined();
      expect(darkCanvas).toBeDefined();
      expect(written(indexHtml, "boot-background")).toEqual([lightCanvas, darkCanvas]);
      expect(written(indexHtml, "boot-foreground")).toEqual(written(newDesignCss, "nd-text"));
      expect(indexHtml).toContain(`<meta name="theme-color" content="${darkCanvas}" />`);
      expect(JSON.parse(manifest)).toMatchObject({
        background_color: darkCanvas,
        theme_color: darkCanvas,
      });
    });

    it.each<[string, { storage?: Record<string, string>; storageThrows?: boolean }]>([
      ["nothing is stored", {}],
      ["system is chosen", { storage: { [THEME_STORAGE_KEY]: "system" } }],
      ["a deleted theme is stored", { storage: { [THEME_STORAGE_KEY]: "gone" } }],
      ["storage is blocked", { storageThrows: true }],
    ])("opens on the new design's canvas when %s", (_, options) => {
      for (const prefersDark of [false, true]) {
        const boot = runBootScript({ ...options, prefersDark });
        const canvas = prefersDark ? darkCanvas : lightCanvas;
        expect(boot.isDark).toBe(prefersDark);
        expect(boot.backgroundColor).toBe(canvas);
        expect(boot.metaContent).toBe(canvas);
        expect(boot.bootVariables).toEqual({});
      }
    });

    it.each(["light", "dark"])("opens on the new design's canvas when %s is chosen", (mode) => {
      const boot = runBootScript({
        storage: { [THEME_STORAGE_KEY]: mode },
        prefersDark: mode === "light",
      });
      const canvas = mode === "dark" ? darkCanvas : lightCanvas;
      expect(boot.backgroundColor).toBe(canvas);
      expect(boot.metaContent).toBe(canvas);
      expect(boot.bootVariables).toEqual({});
    });
  });
});
