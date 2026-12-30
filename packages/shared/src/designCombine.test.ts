import { type DesignCombineOperation, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  combinedAs,
  combineDesignAreas,
  combineMemory,
  designAreaOf,
  type DesignCombined,
  withoutCombinations,
} from "./designCombine.ts";
import { type DesignPath, writeDesignPath } from "./designPath.ts";

const ALL = ["unite", "subtract", "intersect", "exclude"] as const;
const area = (type: string, props: DesignProps, combined: DesignCombined | null = null) =>
  designAreaOf({ type, props }, combined)!;
const square = (x: number, y: number, side = 100, more: DesignProps = {}) =>
  area("rectangle", { x, y, width: side, height: side, ...more });
const combine = (operation: DesignCombineOperation, ...shapes: ReturnType<typeof area>[]) =>
  combineDesignAreas(shapes, [operation])[0]!;
/** Of straight sides only. Holes turn the other way. */
const surface = (path: DesignPath) =>
  Math.abs(
    path.reduce(
      (sum, { points }) =>
        sum +
        points.reduce((part, { x, y }, index) => {
          const next = points[(index + 1) % points.length]!;
          return part + (x * next.y - next.x * y) / 2;
        }, 0),
      0,
    ),
  );

describe("combining shapes", () => {
  it("makes what each operation says of two squares that overlap", () => {
    const made = combineDesignAreas([square(0, 0), square(50, 50)], ALL);
    expect(made.map(({ path }) => surface(path))).toEqual([17_500, 7_500, 2_500, 15_000]);
    expect(made.map(({ bounds }) => bounds)).toEqual([
      { x: 0, y: 0, width: 150, height: 150 },
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 50, y: 50, width: 50, height: 50 },
      { x: 0, y: 0, width: 150, height: 150 },
    ]);
  });

  it("takes every other shape out of the one at the back", () => {
    const { path } = combine("subtract", square(0, 0), square(80, 0), square(0, 80));
    expect(surface(path)).toBe(6_400);
  });

  it("leaves no point in the middle of a straight side", () => {
    const { path } = combine("unite", square(0, 0), square(100, 0), square(50, 0));
    expect(writeDesignPath(path).match(/[ML]/g)).toHaveLength(4);
  });

  it("cuts a hole, and keeps the curves of round shapes", () => {
    const hole = area("ellipse", { x: 25, y: 25, width: 50, height: 50 });
    const { path } = combine("subtract", square(0, 0), hole);
    expect(path).toHaveLength(2);
    expect(writeDesignPath(path)).toContain("C");
  });

  it("follows turned shapes, round corners and combinations of others", () => {
    const turned = square(0, 0, 100, { rotation: 45 });
    expect(combine("unite", turned).bounds!.width).toBeCloseTo(Math.SQRT2 * 100, 3);
    const round = combine("unite", square(0, 0, 100, { corners: { topLeft: 200 } }));
    expect(round.bounds).toEqual({ x: 0, y: 0, width: 100, height: 100 });
    expect(writeDesignPath(round.path)).toContain("C");
    const inner = combine("unite", square(0, 0), square(100, 0));
    const outer = combine("subtract", area("combination", { x: 10, y: 20 }, inner), square(10, 20));
    expect(outer.bounds).toEqual({ x: 110, y: 20, width: 100, height: 100 });
  });

  it("closes an open path, and follows its fill rule", () => {
    const open = area("path", { data: "M0,0L100,0L100,100L0,100" });
    expect(surface(combine("intersect", open, square(0, 0, 50)).path)).toBe(2_500);
    const data = "M0,0L100,0L100,100L0,100ZM25,25L75,25L75,75L25,75Z";
    const full = combine("intersect", area("path", { data }), square(25, 25, 50));
    expect(surface(full.path)).toBe(2_500);
    const hollow = area("path", { data, fillRule: "evenodd" });
    expect(combine("intersect", hollow, square(25, 25, 50)).bounds).toBeNull();
  });

  it("leaves nothing of shapes apart, and says where they were", () => {
    const { path, bounds, around, hasFailed } = combine("intersect", square(0, 0), square(200, 0));
    expect({ path, bounds, hasFailed }).toEqual({ path: [], bounds: null, hasFailed: false });
    expect(around).toEqual({ x: 0, y: 0, width: 300, height: 100 });
  });

  it("leaves a hidden shape out", () => {
    expect(
      designAreaOf({ type: "rectangle", props: { width: 5, height: 5, hidden: true } }, null),
    ).toBeNull();
  });

  it("gives up at once on what would take too long, with all the shapes as they are", () => {
    const zigzag = (shift: number) => {
      const spots = Array.from(
        { length: 400 },
        (_, index) => `L${(index * 7919 + shift) % 1000},${(index * 104_729 + shift) % 997}`,
      );
      return area("path", { data: `M0,0${spots.join("")}Z` });
    };
    const fan = (count: number, turn: number) => {
      const spots = Array.from({ length: count }, (_, index) => {
        const angle = (index * Math.PI * 2) / count + turn;
        const out = index % 2 === 0 ? 5 : 100;
        return `${100 + out * Math.cos(angle)},${100 + out * Math.sin(angle)}`;
      });
      return area("path", { data: `M${spots.join("L")}Z` });
    };
    const rest = square(700, 600, 1_000);
    const cut = area(
      "combination",
      {},
      combine("subtract", area("ellipse", { width: 1_000, height: 1_000 }), rest),
    );
    for (const shapes of [
      [zigzag(0), zigzag(13)],
      // One over the other, again and again.
      Array.from({ length: 100 }, () => area("ellipse", { width: 60, height: 60 })),
      Array.from({ length: 400 }, (_, row) => square(0, row / 10, 100)),
      // Hardly any of their sides cross, and they are all in the middle.
      [fan(600, 0), fan(600, 0.001)],
      // The same curve, cut elsewhere: they cross nowhere, or everywhere.
      [area("ellipse", { width: 1_000, height: 1_000 }), cut],
      Array.from({ length: 60 }, (_, at) =>
        area("ellipse", { x: at, y: at, width: 300 - 2 * at, height: 300 - 2 * at }),
      ),
    ]) {
      expect(combine("unite", ...shapes)).toMatchObject({ hasFailed: true, isPending: false });
    }
  });

  it("combines icons, letters and patterns that a person draws", () => {
    const rings = Array.from({ length: 12 }, (_, at) =>
      area("ellipse", { x: at * 10, y: at * 10, width: 300 - at * 20, height: 300 - at * 20 }),
    );
    expect(combine("exclude", ...rings).path).toHaveLength(12);
    const holes = Array.from({ length: 90 }, (_, at) =>
      square(10 + (at % 10) * 20, 10 + Math.floor(at / 10) * 20, 10),
    );
    expect(combine("subtract", square(0, 0, 300), ...holes).path).toHaveLength(91);
    const burst = (rotation: number) =>
      area("star", { width: 200, height: 200, points: 30, innerRadius: 0.5, rotation });
    expect(combine("unite", burst(0), burst(3)).hasFailed).toBe(false);
  });
});

describe("combining many", () => {
  const box = (x: number, more: DesignProps = {}) => ({
    x,
    y: x,
    width: 100,
    height: 100,
    ...more,
  });
  /** Out of time once it is asked `times` times. */
  const after = (times: number) => {
    let left = times;
    return () => left-- <= 0;
  };
  const never = () => false;
  const pair = (more: DesignProps = {}, front: DesignProps = {}) => [
    { shape: { type: "ellipse", props: box(0, more) }, made: null },
    { shape: { type: "rectangle", props: box(40, front) }, made: null },
  ];

  it("works out once what has the same outlines, whatever the colors", () => {
    const combineOnce = combineMemory();
    const fills = (color: string) => ({ fills: { base: { order: "a0", kind: "solid", color } } });
    const made = combineOnce(pair(), "unite", never);
    const copies = ["#ff8800", "#0000ff"].flatMap((color) => [
      combineOnce(pair(fills(color)), "unite", after(0)),
      combineOnce(pair({}, fills(color)), "unite", after(0)),
    ]);
    for (const copy of copies) expect(copy).toBe(made);
    expect(combineOnce(pair({ width: 90 }), "unite", never)).not.toBe(made);
    expect(combineOnce(pair(), "subtract", never).path).not.toEqual(made.path);
  });

  it("works it out again for each setting that the outline of a shape reads", () => {
    const base = { x: 10, y: 10, width: 60, height: 60, data: "M0,0L60,0L60,60Z" };
    const other: DesignProps = {
      x: 20,
      y: 20,
      width: 70,
      height: 70,
      rotation: 30,
      hidden: true,
      corners: { topLeft: 9 },
      sides: 8,
      points: 7,
      innerRadius: 0.7,
      data: "M0,0L60,0L0,60Z",
      fillRule: "evenodd",
    };
    const inner = combine("unite", square(0, 0), square(50, 50));
    for (const type of ["rectangle", "ellipse", "polygon", "star", "path", "combination"]) {
      const made = type === "combination" ? inner : null;
      const read = new Set<string>();
      const watched = new Proxy<DesignProps>(base, {
        get: (props, name) => {
          read.add(String(name));
          return props[String(name)];
        },
      });
      expect(designAreaOf({ type, props: watched }, made)).not.toBeNull();
      const combineOnce = combineMemory();
      const withProps = (props: DesignProps) =>
        combineOnce([{ shape: { type, props }, made }, ...pair()], "unite", never);
      const first = withProps(base);
      expect(withProps({ ...base })).toBe(first);
      for (const name of read) {
        expect(other, `another ${name}`).toHaveProperty(name);
        const changed = withProps({ ...base, [name]: other[name]! });
        expect(changed, `${name} of a ${type}`).not.toBe(first);
      }
    }
  });

  it("does not keep what it had no time for, and says so of what holds it", () => {
    const combineOnce = combineMemory();
    const waiting = combineOnce(pair(), "unite", after(0));
    expect(waiting).toMatchObject({ isPending: true, hasFailed: false });
    const holding = (made: DesignCombined) => [
      { shape: { type: "combination", props: {} }, made },
      { shape: { type: "rectangle", props: box(80) }, made: null },
    ];
    expect(combineOnce(holding(waiting), "unite", never).isPending).toBe(true);
    const inner = combineOnce(pair(), "unite", after(1));
    expect(inner).toMatchObject({ isPending: false, hasFailed: false });
    expect(combineOnce(holding(inner), "unite", never).bounds).toMatchObject({ width: 180 });
  });

  it("fails for good with too many shapes, and with one that failed", () => {
    const many = Array.from({ length: 101 }, (_, index) => ({
      shape: { type: "rectangle", props: box(index * 200) },
      made: null,
    }));
    const combineOnce = combineMemory();
    const failed = combineOnce(many, "unite", never);
    expect(failed).toMatchObject({ hasFailed: true, isPending: false });
    const outer = [{ shape: { type: "combination", props: {} }, made: failed }, ...pair()];
    expect(combineOnce(outer, "unite", never).hasFailed).toBe(true);
  });
});

describe("what is drawn of a combination", () => {
  const element = (id: string, type: string, props: DesignProps) => ({
    id: DesignElementId.make(id),
    parentId: DesignElementId.make("page"),
    order: "a0",
    type,
    version: 3,
    props,
  });
  const fills = { base: { order: "a0", kind: "solid", color: "#ff8800" } };

  it("is a path with its looks", () => {
    const one = element("one", "combination", { operation: "subtract", fills, x: 10 });
    const drawn = combinedAs(one, combine("unite", square(0, 0), square(100, 0)));
    expect(drawn).toMatchObject({ type: "path", version: 3, props: { fills, x: 10, width: 200 } });
    expect(drawn.props).not.toHaveProperty("operation");
  });

  it("is a group with none of them when its shapes are left as they are", () => {
    const one = element("one", "combination", { operation: "exclude", fills, opacity: 0.5, x: 10 });
    const shape = element("shape", "rectangle", { fills });
    const group = { ...one, type: "group", props: { x: 10 } };
    const failed = { path: [], bounds: null, around: null, hasFailed: true, isPending: false };
    expect(combinedAs(one, failed)).toEqual(group);
    // An app that does not know combinations gets them that way.
    expect(withoutCombinations([one, shape])).toEqual([group, shape]);
  });

  it("is written once for all the copies", () => {
    const made = combine("unite", square(0, 0), square(50, 50));
    const [{ points, closed }] = made.path as [DesignPath[number]];
    const read = vi.fn(() => points);
    const part: DesignPath[number] = Object.defineProperty({ points, closed }, "points", {
      get: read,
    });
    const counted = { ...made, path: [part] };
    const copyAt = (x: number) => combinedAs(element(`c${x}`, "combination", { x }), counted);
    const first = copyAt(0);
    const before = read.mock.calls.length;
    expect(copyAt(1).props).toEqual({ ...first.props, x: 1 });
    expect(read).toHaveBeenCalledTimes(before);
  });
});
