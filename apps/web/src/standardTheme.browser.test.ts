import { expect, it } from "vite-plus/test";

import "~/index.css";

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

function resolve(variable: string): string {
  const probe = document.createElement("div");
  probe.style.backgroundColor = `var(${variable})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
}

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

const root = document.documentElement;

/** Leaves the page as it was found, for the test that follows. */
const plainRoot = () => ({
  [Symbol.dispose]: () => {
    root.removeAttribute("data-theme-id");
    root.style.removeProperty("--app-theme-canvas");
    root.classList.remove("dark");
  },
});

it.each(["light", "dark"] as const)("keeps the app's text readable in %s", (mode) => {
  using _root = plainRoot();
  root.classList.toggle("dark", mode === "dark");
  const color = (variable: string) => paint(resolve(variable), "#fff");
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
  using _root = plainRoot();
  root.dataset.themeId = "imported";
  root.style.setProperty("--app-theme-canvas", "rgb(10, 20, 30)");
  expect(resolve("--background")).toBe("rgb(10, 20, 30)");
  expect(resolve("--nd-panel")).toBe("rgb(10, 20, 30)");
});
