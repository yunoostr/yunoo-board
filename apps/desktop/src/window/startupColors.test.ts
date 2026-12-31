// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import { expect, it } from "vite-plus/test";

import { STARTUP_COLORS } from "./startupColors.ts";

const css = NodeFS.readFileSync(
  new URL("../../../web/src/new-design.css", import.meta.url),
  "utf8",
);

it("opens the window in the colors the new design paints", () => {
  // Each standard color is written twice in the file: light, then dark.
  const written = (name: string) =>
    [...css.matchAll(new RegExp(`^ +--nd-${name}: (#[0-9a-f]{6});`, "gm"))].map(([, hex]) => hex);
  for (const [key, name] of [
    ["canvas", "canvas"],
    ["panel", "panel"],
    ["text", "text"],
    ["textMuted", "text-muted"],
    ["lineSelected", "line-selected"],
  ] as const) {
    expect(written(name), name).toEqual([STARTUP_COLORS.light[key], STARTUP_COLORS.dark[key]]);
  }
});
