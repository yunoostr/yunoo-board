import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { patchDesignProps } from "./designElement.ts";

const solid = { order: "a0", kind: "solid", color: "#ff6a3d" };
const patched = (type: string, props: object, patch: object) =>
  patchDesignProps(type, props as never, patch as never);

describe("patchDesignProps", () => {
  it("keeps what this version does not know, beside and inside what it changes", () => {
    const stored = {
      x: 10,
      glow: { size: 4 },
      corners: { topLeft: 8, smoothing: 0.6 },
      fills: {
        base: { ...solid, grain: { amount: 0.2 } },
        mesh: { order: "a1", kind: "mesh", grid: [1, 2] },
      },
    };
    const result = patched("rectangle", stored, {
      x: 12,
      corners: { topLeft: 4 },
      fills: { base: { color: "#000000" }, top: { ...solid, order: "a2" } },
    });
    expect(Result.getOrThrow(result)).toEqual({
      ...stored,
      x: 12,
      corners: { topLeft: 4, smoothing: 0.6 },
      fills: {
        base: { ...solid, color: "#000000", grain: { amount: 0.2 } },
        mesh: stored.fills.mesh,
        top: { ...solid, order: "a2" },
      },
    });
    // An entry of an unknown kind can still go.
    expect(Result.getOrThrow(patched("rectangle", stored, { fills: { mesh: null } }))).toEqual({
      ...stored,
      fills: { base: stored.fills.base },
    });
  });

  it("ends the link of a color that changes, unless the change says what it follows", () => {
    const clay = { ...solid, colorId: "clay" };
    const color = "#000000";
    const fillsAfter = (base: object, patch: object) =>
      Result.getOrThrow(patched("rectangle", { fills: { base } }, { fills: { base: patch } }))
        .fills;
    expect(fillsAfter(clay, { color })).toEqual({ base: { ...solid, color } });
    expect(fillsAfter(clay, { opacity: 0.5 })).toEqual({ base: { ...clay, opacity: 0.5 } });
    expect(fillsAfter(clay, { color, colorId: "sand" })).toEqual({
      base: { ...solid, color, colorId: "sand" },
    });
    const gradient = (stop: object) => ({
      order: "a0",
      kind: "linear",
      from: { x: 0, y: 0 },
      to: { x: 1, y: 1 },
      stops: { a: { at: 0, ...stop } },
    });
    expect(
      fillsAfter(gradient({ color: "#ffffff", colorId: "clay" }), { stops: { a: { color } } }),
    ).toEqual({ base: gradient({ color }) });
  });

  it.each([
    ["a setting of no element", "rectangle", { onclick: "x" }],
    ["a setting of another type", "ellipse", { corners: { topLeft: 1 } }],
    ["an unknown field of a known entry", "rectangle", { fills: { a: { ...solid, url: "x" } } }],
    ["an unknown kind of entry", "rectangle", { fills: { a: { order: "a0", kind: "script" } } }],
    ["an entry that lacks what it needs", "rectangle", { fills: { a: { color: "#000000" } } }],
    ["an entry id that is not one", "rectangle", { fills: { "a b": solid } }],
    ["a color that is not one", "rectangle", { fills: { a: { ...solid, color: "url(x)" } } }],
    ["a number out of range", "rectangle", { width: -1 }],
    ["an address in place of a file", "image", { asset: "https://example.com/a.png" }],
    ["markup in a path", "path", { data: 'M0 0"/><script>' }],
    ["a path that says half a curve", "path", { data: "M0,0C1,1 2,2" }],
    ["a path that starts nowhere", "path", { data: "L10,10" }],
    ["a path of too many points", "path", { data: "M0 0".padEnd(40_004, "L1 1") }],
    ["a path that goes too far", "path", { data: "M0,0L2000000,0" }],
    ["a setting in place of a map", "rectangle", { fills: [solid] }],
    ["a type this version does not know", "hologram", { x: 1 }],
  ])("refuses %s", (_, type, patch) => {
    expect(Result.isFailure(patched(type, {}, patch))).toBe(true);
  });
});
