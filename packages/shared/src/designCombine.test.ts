import { type DesignCombineOperation, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  combineBudget,
  combineDesignAreas,
  combineDesignShapes,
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
    for (const shapes of [
      [zigzag(0), zigzag(13)],
      // One over the other, again and again.
      Array.from({ length: 100 }, () => area("ellipse", { width: 60, height: 60 })),
      Array.from({ length: 101 }, (_, index) => square(index * 200, 0)),
    ]) {
      const { path, hasFailed } = combine("unite", ...shapes);
      expect(hasFailed).toBe(true);
      expect(path).toHaveLength(shapes.length);
    }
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

  it("has a path in the place of each, and none of its shapes", () => {
    const fills = { base: { order: "a0", kind: "solid", color: "#ff8800" } };
    const beside = element("beside", "page", "rectangle", side(0), 1);
    const drawn = withoutCombinations([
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

  it("is made in good time, however many there are", () => {
    const many = Array.from({ length: 2_000 }, (_, index) => [
      element(`c${index}`, "page", "combination", {}),
      element(`a${index}`, `c${index}`, "ellipse", side(0), 1),
      element(`b${index}`, `c${index}`, "ellipse", side(50), 2),
    ]).flat();
    const drawn = withoutCombinations([page, ...many]);
    expect(drawn).toHaveLength(2_001);
    // Past the budget, the two shapes are one path that is not combined.
    expect(drawn.at(-1)!.props).toMatchObject({ fillRule: "nonzero", width: 150 });
    expect(drawn[1]!.props).toMatchObject({ fillRule: "evenodd", width: 150 });
  });

  it("spends one budget on a whole file, whatever its combinations are made of", () => {
    // Wide curves, one over the other: hardly any of them cross, and all have to be compared.
    const wide = Array.from(
      { length: 80 },
      (_, row) => `M0,${4 * row}C300,${4 * row + 1} 600,${4 * row + 1} 900,${4 * row}Z`,
    ).join("");
    const many = Array.from({ length: 1_000 }, (_, index) => [
      element(`c${index}`, "page", "combination", {}),
      element(`p${index}`, `c${index}`, "path", { data: wide }),
    ]).flat();
    const drawn = withoutCombinations([page, ...many]);
    expect(drawn).toHaveLength(1_001);
    expect(drawn[1]!.props.fillRule).toBe("evenodd");
    expect(drawn.at(-1)!.props.fillRule).toBe("nonzero");
  });

  it("carries only so many points from a combination to the one around it", () => {
    const budget = combineBudget("file");
    const made = combine("unite", square(0, 0));
    const whole = { ...made, path: Array.from({ length: 9_000 }, () => made.path[0]!) };
    const inside = { shape: { type: "combination", props: {} }, made: whole };
    // Too many to combine, and still all there.
    const first = combineDesignShapes([inside], "unite", budget);
    expect(first).toMatchObject({ hasFailed: true, bounds: made.bounds });
    combineDesignShapes([inside], "unite", budget);
    const third = combineDesignShapes([inside], "unite", budget);
    expect(third).toMatchObject({ hasFailed: true, path: [] });
  });

  it("counts nothing once the budget is spent", () => {
    const budget = { ...combineBudget("file"), crossings: 0 };
    const { work } = budget;
    const [made] = combineDesignAreas([square(0, 0), square(50, 50)], ["unite"], budget);
    expect(made!.hasFailed).toBe(true);
    expect(budget.work).toBe(work);
  });
});
