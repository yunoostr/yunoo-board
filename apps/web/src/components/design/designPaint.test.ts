import { describe, expect, it } from "vite-plus/test";

import {
  boxBackground,
  boxPath,
  castShadows,
  effectStyle,
  inkAround,
  letterPaint,
  shapePaints,
} from "./designPaint";

const size = { width: 200, height: 100 };
const solid = (order: string, color: string) => ({ order, kind: "solid", color });
const down = {
  order: "a1",
  kind: "linear",
  from: { x: 0.5, y: 0 },
  to: { x: 0.5, y: 1 },
  stops: { b: { at: 1, color: "#0000ff" }, a: { at: 0, color: "#ff0000" } },
};

describe("fills", () => {
  const fills = { top: solid("a2", "#ff0000"), middle: down, base: solid("a0", "#ffffff") };
  const hide = (id: keyof typeof fills) => ({ ...fills, [id]: { ...fills[id], hidden: true } });
  const layers = (shown: Parameters<typeof boxBackground>[0]) =>
    [...(boxBackground(shown, size) ?? "").matchAll(/linear-gradient\(([^,]*)/g)].map(
      ([, first]) => first,
    );

  it("paints three of them in their order, the last one on top, and hides them one by one", () => {
    expect(layers(fills)).toEqual(["#ff0000", "180deg", "#ffffff"]);
    expect(layers(hide("top"))).toEqual(["180deg", "#ffffff"]);
    expect(layers(hide("middle"))).toEqual(["#ff0000", "#ffffff"]);
    expect(layers(hide("base"))).toEqual(["#ff0000", "180deg"]);
    expect(shapePaints(hide("top"), size).map(({ id }) => id)).toEqual(["base", "middle"]);
  });

  it("puts a gradient between its two points, whatever the shape of the box", () => {
    const background = (from: object, to: object) =>
      boxBackground({ one: { ...down, from, to } as never }, size);
    expect(background(down.from, down.to)).toBe(
      "linear-gradient(180deg, #ff0000 0px, #0000ff 100px)",
    );
    // From a quarter to half of the width: 50 units from the left, 50 long.
    expect(background({ x: 0.25, y: 0.5 }, { x: 0.5, y: 0.5 })).toBe(
      "linear-gradient(90deg, #ff0000 50px, #0000ff 100px)",
    );
    expect(background(down.from, down.from)).toBe("linear-gradient(#0000ff, #0000ff)");
    expect(boxBackground({ one: { ...down, kind: "radial", opacity: 0.5 } }, size)).toBe(
      "radial-gradient(circle 100px at 100px 0px, color-mix(in srgb, #ff0000 50%, transparent) 0px, color-mix(in srgb, #0000ff 50%, transparent) 100px)",
    );
  });

  it("leaves out what it cannot paint, and stays empty without any", () => {
    const image = { order: "a0", kind: "image", asset: "a".repeat(64), fit: "cover" };
    expect(boxBackground({ odd: { order: "a0", kind: "later" }, image }, size)).toBeUndefined();
    expect(boxBackground(undefined, size)).toBeUndefined();
  });

  it("makes a text black without a fill, and unseen when all of them are hidden", () => {
    expect(letterPaint(undefined, size)).toEqual({ color: "#000000" });
    const base = solid("a0", "#ff0000");
    expect(letterPaint({ base }, size)).toEqual({ color: "#ff0000" });
    expect(letterPaint({ base: { ...base, hidden: true } }, size).color).toBe("transparent");
    expect(letterPaint({ base, down }, size).background).toContain("180deg");
  });
});

describe("the edge of a box", () => {
  it("shrinks corners that do not fit, as CSS does", () => {
    const corners = { topLeft: 100, bottomLeft: 100, topRight: 0, bottomRight: 0 };
    expect(boxPath(size, corners, 0)).toBe(
      "M50,0L200,0L200,100L50,100A50,50 0 0 1 0,50L0,50A50,50 0 0 1 50,0Z",
    );
  });
  it("goes no further in than the middle", () => {
    expect(boxPath(size, undefined, -80)).toBe("M80,50L120,50L120,50L80,50L80,50Z");
  });
});

describe("effects", () => {
  const shadow = {
    order: "a0",
    kind: "shadow",
    x: 0,
    y: 10,
    blur: 20,
    spread: 5,
    color: "#000000",
  };
  const effects = {
    shadow,
    inside: { ...shadow, order: "a1", kind: "inner-shadow", spread: 0 },
    blur: { order: "a2", kind: "blur", radius: 3 },
    behind: { order: "a3", kind: "background-blur", radius: 8 },
    unseen: { ...shadow, order: "a4", hidden: true },
  };
  it("gives a box its shadows, and any other shape the shadow of what is drawn", () => {
    expect(effectStyle("rectangle", effects, "cast")).toEqual({
      boxShadow: "inset 0px 10px 20px 0px #000000, 0px 10px 20px 5px #000000",
      filter: "blur(3px)",
      backdropFilter: "blur(8px)",
    });
    expect(effectStyle("star", effects, "cast")).toEqual({
      filter: "drop-shadow(0px 10px 10px #000000) blur(3px)",
      backdropFilter: "blur(8px)",
    });
    expect(effectStyle("text", effects, "cast").backdropFilter).toBeUndefined();
    expect(effectStyle("rectangle", undefined, "cast")).toEqual({});
  });

  it("casts several shadows of a star at once, and only as many as a page can take", () => {
    const some = (count: number, blur: number, front = blur) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, at) => [
          `s${at}`,
          { ...shadow, order: `a${at}`, blur: at === count - 1 ? front : blur },
        ]),
      );
    const cast = (effects: ReturnType<typeof some>) => castShadows(effects).map(({ id }) => id);
    expect(effectStyle("star", some(8, 20), "cast")).toEqual({ filter: 'url("#cast")' });
    expect(cast(some(8, 20))).toEqual(["s7", "s6", "s5", "s4"]);
    expect(cast(some(3, 40))).toEqual(["s2", "s1"]);
    // One alone is cheap whatever its blur.
    expect(cast(some(3, 5, 10_000))).toEqual(["s2"]);
    expect(effectStyle("star", some(3, 5, 10_000), "cast").filter).toMatch(/^drop-shadow/);
    expect(effectStyle("rectangle", some(8, 20), "cast").boxShadow?.split("#")).toHaveLength(9);
  });

  it("counts what is painted around an element, which its size does not", () => {
    const rect = { x: 0, y: 0, ...size };
    expect(inkAround("rectangle", { effects: { shadow } }, rect)).toEqual({
      x: -35,
      y: -25,
      width: 270,
      height: 170,
    });
    const stroke = { order: "a0", color: "#000000", width: 4, align: "outside" };
    expect(inkAround("rectangle", { strokes: { stroke } }, rect).x).toBe(-4);
    expect(inkAround("rectangle", {}, rect)).toBe(rect);
  });
});
