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
    for (const shapes of [
      [zigzag(0), zigzag(13)],
      // One over the other, again and again.
      Array.from({ length: 100 }, () => area("ellipse", { width: 60, height: 60 })),
      Array.from({ length: 400 }, (_, row) => square(0, row / 10, 100)),
      // Hardly any of their sides cross, and they are all in the middle.
      [fan(600, 0), fan(600, 0.001)],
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

describe("a file for an app that does not know combinations", () => {
  const element = (
    id: string,
    parentId: string | null,
    type: string,
    props: DesignProps,
    at = 0,
  ) => ({
    id: DesignElementId.make(id),
    parentId: parentId === null ? null : DesignElementId.make(parentId),
    order: `a${at}`,
    type,
    version: 3,
    props,
  });
  const side = (x: number) => ({ x, y: 0, width: 100, height: 100 });
  const page = element("page", null, "page", {});
  const drawnOf = (elements: Parameters<typeof withoutCombinations>[0]) =>
    withoutCombinations(elements, combineMemory(), () => false).drawn;
  /** Out of time once it is asked `times` times. */
  const after = (times: number) => {
    let left = times;
    return () => left-- <= 0;
  };

  it("has a path in the place of each, and none of its shapes", () => {
    const fills = { base: { order: "a0", kind: "solid", color: "#ff8800" } };
    const beside = element("beside", "page", "rectangle", side(0), 1);
    const drawn = drawnOf([
      page,
      // Listed in no order: `order` says which is at the back.
      element("front", "outer", "rectangle", side(60), 2),
      element("outer", "page", "combination", { operation: "subtract", fills, x: 10 }, 2),
      element("inner", "outer", "combination", {}, 1),
      element("one", "inner", "rectangle", side(0), 1),
      element("two", "inner", "rectangle", side(100), 2),
      beside,
    ]);
    expect(drawn.map(({ id }) => id)).toEqual(["page", "outer", "beside"]);
    expect(drawn[1]).toMatchObject({
      type: "path",
      version: 3,
      props: { fills, x: 10, width: 200 },
    });
    expect(drawn[1]!.props).not.toHaveProperty("operation");
    expect(drawn[2]).toBe(beside);
  });

  it("has all the icons of a large page, in as many goes as they take", () => {
    const icons = Array.from({ length: 1_500 }, (_, index) => [
      element(`icon${index}`, "page", "combination", { operation: "subtract", x: index * 200 }),
      element(`back${index}`, `icon${index}`, "ellipse", side(0), 0),
      ...[1, 2, 3, 4].map((at) =>
        element(`hole${index}-${at}`, `icon${index}`, "rectangle", side(at * 20), at),
      ),
    ]).flat();
    const file = [page, ...icons];
    const combine = combineMemory();
    const first = withoutCombinations(file, combine, after(400));
    expect(first.isPending).toBe(true);
    const typeOf = (id: string) => first.drawn.find((each) => each.id === id)?.type;
    // The first ones are done. The last ones are the shapes as they were, for now.
    expect([typeOf("icon0"), typeOf("back0")]).toEqual(["path", undefined]);
    expect([typeOf("icon1499"), typeOf("back1499")]).toEqual(["group", "ellipse"]);
    let last = first;
    for (let go = 0; go < 3; go++) last = withoutCombinations(file, combine, after(400));
    expect(last.isPending).toBe(false);
    expect(last.drawn).toHaveLength(1_501);
    const [, one] = drawnOf([page, ...icons.slice(0, 6)]);
    for (const { type, props } of last.drawn.slice(1)) {
      expect({ type, props: { ...props, x: 0 } }).toEqual({ type: "path", props: one!.props });
    }
  });

  it("leaves shapes that are too much to combine as they are, with their own looks", () => {
    const many = Array.from({ length: 101 }, (_, index) =>
      element(`s${index}`, "inner", "rectangle", side(index * 200), index),
    );
    const file = [
      page,
      element("outer", "page", "combination", { operation: "exclude", x: 5, opacity: 0.5 }),
      element("inner", "outer", "combination", { y: 7 }, 1),
      element("two", "outer", "rectangle", side(100), 2),
      ...many,
    ];
    const { drawn, isPending } = withoutCombinations(file, combineMemory(), () => false);
    expect(isPending).toBe(false);
    expect(drawn).toHaveLength(file.length);
    expect(drawn[1]).toMatchObject({ type: "group", props: { x: 5 } });
    expect(drawn[1]!.props).not.toHaveProperty("opacity");
    expect(drawn[2]).toMatchObject({ type: "group", props: { y: 7 } });
    expect(drawn.slice(3)).toEqual(file.slice(3));
  });

  it("writes the outline of a combination once, for all its copies", () => {
    const made = combine("unite", square(0, 0), square(50, 50));
    const [{ points, closed }] = made.path as [DesignPath[number]];
    const read = vi.fn(() => points);
    const part: DesignPath[number] = Object.defineProperty({ points, closed }, "points", {
      get: read,
    });
    const counted = { ...made, path: [part] };
    const copyAt = (x: number) =>
      combinedAs(element(`c${x}`, "page", "combination", { x }), counted);
    const first = copyAt(0);
    const before = read.mock.calls.length;
    expect(copyAt(1).props).toEqual({ ...first.props, x: 1 });
    expect(read).toHaveBeenCalledTimes(before);
  });
});
