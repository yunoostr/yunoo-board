import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import type { DesignOperation } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { at, fileOf, treeOf } from "../../../test/designFile";
import {
  align,
  allBeside,
  deleteAll,
  gapBetween,
  holdTogether,
  moveAll,
  outermost,
  placeAround,
  resizeAll,
  rowAxis,
  scaleTo,
  spread,
  stack,
  toggleAll,
  turnAll,
  ungroup,
} from "./designArrange";
import type { DesignPlace } from "./designGeometry";

const EVERYWHERE = { x: -5000, y: -5000, width: 10000, height: 10000 };
const FREE = { reach: 0, seen: EVERYWHERE };
const after = (file: DesignElements, operations: ReadonlyArray<DesignOperation>) =>
  withDesignOperations(file, operations);
const touched = (operations: ReadonlyArray<DesignOperation>) => operations.map(({ id }) => id);
const drag = (
  file: DesignElements,
  ids: ReadonlyArray<string>,
  lead: string,
  by: { x: number; y: number },
  point = { x: -4000, y: -4000 },
  snap = FREE,
) => moveAll(treeOf(file), ids, lead, { by, point, straight: false, snap });
const expectPlace = (one: DesignPlace, other: DesignPlace) => {
  expect(one.middle.x).toBeCloseTo(other.middle.x, 1);
  expect(one.middle.y).toBeCloseTo(other.middle.y, 1);
  expect(one.width).toBeCloseTo(other.width, 1);
  expect(one.height).toBeCloseTo(other.height, 1);
  expect((((one.angle - other.angle) % 360) + 360) % 360).toBeCloseTo(0, 2);
};

const box = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });
/** Three boxes on the page, and a locked one. */
const ROW = fileOf(
  ["a", "page", "rectangle", box(0, 0)],
  ["b", "page", "rectangle", box(130, 40, 60)],
  ["c", "page", "ellipse", box(400, 10, 200, 80)],
  ["still", "page", "rectangle", { ...box(700, 300), locked: true }],
);
const ALL = ["a", "b", "c", "still"];
/** A turned frame with a turned box in it, and a box beside. */
const TURNED = fileOf(
  ["frame", "page", "frame", { x: 100, y: 50, width: 400, height: 300, rotation: 30 }],
  ["in", "frame", "rectangle", { ...box(40, 60, 120, 80), rotation: -75 }],
  ["too", "frame", "rectangle", box(200, 20)],
  ["out", "page", "rectangle", { ...box(700, 20), rotation: 10 }],
);

describe("moving several elements", () => {
  it("leaves what is locked where it is", () => {
    const { operations } = drag(ROW, ALL, "a", { x: 20, y: 7 });
    expect(touched(operations)).toEqual(["a", "b", "c"]);
    expect(after(ROW, operations).get("c")!.props).toMatchObject({ x: 420, y: 17 });
  });

  it("moves an element once when its frame is chosen too", () => {
    const { operations } = drag(TURNED, ["in", "frame", "out"], "in", { x: 30, y: -10 });
    expect(touched(operations)).toEqual(["frame", "out"]);
    const before = at(treeOf(TURNED), "in");
    const moved = at(treeOf(after(TURNED, operations)), "in");
    expectPlace(moved, {
      ...before,
      middle: { x: before.middle.x + 30, y: before.middle.y - 10 },
    });
  });

  it("puts all of them in the frame under the pointer, without a jump", () => {
    const { operations } = drag(TURNED, ["out", "too"], "out", { x: 0, y: 0 }, { x: 300, y: 200 });
    const file = after(TURNED, operations);
    expect(file.get("out")!.parentId).toBe("frame");
    expectPlace(at(treeOf(file), "out"), at(treeOf(TURNED), "out"));
  });
});

describe("guides", () => {
  const snap = { reach: 6, seen: EVERYWHERE };

  it("stops at an edge that is near, and says how far the neighbour is", () => {
    // Its left edge ends 3 from that of the box above.
    const file = fileOf(
      ["top", "page", "rectangle", box(100, 0)],
      ["low", "page", "rectangle", box(300, 200, 40)],
    );
    const { operations, guides } = drag(file, ["low"], "low", { x: -197, y: 0 }, undefined, snap);
    expect(after(file, operations).get("low")!.props.x).toBe(100);
    expect(guides!.lines).toEqual([{ along: "y", at: 100, from: 0, to: 250 }]);
    expect(guides!.gaps).toEqual([{ along: "y", at: 100, from: 50, to: 200 }]);
    const free = drag(file, ["low"], "low", { x: -197, y: 0 }).operations;
    expect(after(file, free).get("low")!.props.x).toBe(103);
  });

  it("does not stop at what is hidden, off screen or moved along", () => {
    const file = fileOf(
      ["hidden", "page", "rectangle", { ...box(100, 0), hidden: true }],
      ["far", "page", "rectangle", box(100, 9000)],
      ["low", "page", "rectangle", box(300, 200, 40)],
      ["along", "page", "rectangle", box(103, 300)],
    );
    const seen = { x: 0, y: 0, width: 800, height: 600 };
    const by = { x: -197, y: 0 };
    const { operations } = drag(file, ["low", "along"], "low", by, undefined, { reach: 6, seen });
    expect(after(file, operations).get("low")!.props.x).toBe(103);
  });

  it("works along the sides of a turned frame", () => {
    const file = fileOf(
      ["frame", "page", "frame", { x: 0, y: 0, width: 400, height: 300, rotation: 90 }],
      ["one", "frame", "rectangle", box(50, 40)],
      ["two", "frame", "rectangle", box(203, 200)],
    );
    // Up on the page is to the left in a frame turned by 90 degrees.
    const { operations } = drag(file, ["two"], "two", { x: 0, y: -150 }, { x: 200, y: 150 }, snap);
    expect(after(file, operations).get("two")!.props).toMatchObject({ x: 50, y: 200 });
  });

  it("holds the side that is resized, to the exact place of the guide", () => {
    const file = fileOf(
      ["top", "page", "rectangle", box(100, 0, 60.5)],
      ["low", "page", "rectangle", box(100, 200, 40)],
    );
    const { operations, guides } = resizeAll(
      treeOf(file),
      ["low"],
      { x: 1, y: 0 },
      { by: { x: 18, y: 0 }, keepsShape: false, snap },
    );
    expect(after(file, operations).get("low")!.props.width).toBe(60.5);
    expect(guides!.lines.map(({ at: line }) => line)).toContain(160.5);
  });
});

describe("lining up and spacing out", () => {
  it.each([
    ["left", "x", [0, 0, 0]],
    ["center", "x", [250, 270, 200]],
    ["right", "x", [500, 540, 400]],
    ["top", "y", [0, 0, 0]],
    ["middle", "y", [20, 20, 5]],
    ["bottom", "y", [40, 40, 10]],
  ] as const)("lines three elements up: %s", (edge, axis, wanted) => {
    const file = after(ROW, align(treeOf(ROW), ALL, edge));
    expect(["a", "b", "c"].map((id) => file.get(id)!.props[axis])).toEqual(wanted);
    expect(file.get("still")).toBe(ROW.get("still"));
  });

  it("lines a single element up in its frame, and does nothing on the page", () => {
    const file = after(TURNED, align(treeOf(TURNED), ["too"], "right"));
    expect(file.get("too")!.props).toMatchObject({ x: 300, y: 20 });
    expect(align(treeOf(ROW), ["a"], "left")).toEqual([]);
  });

  it("shares the room out, or gives each the gap that is asked", () => {
    const tree = treeOf(ROW);
    expect(rowAxis(tree, ALL)).toBe("x");
    expect(gapBetween(tree, ALL, "x")).toBeNull();
    const shared = after(ROW, spread(tree, ALL, "x"));
    expect(["a", "b", "c"].map((id) => shared.get(id)!.props.x)).toEqual([0, 220, 400]);
    const chosen = after(ROW, spread(tree, ALL, "x", 48));
    expect(["a", "b", "c"].map((id) => chosen.get(id)!.props.x)).toEqual([0, 148, 256]);
    expect(gapBetween(treeOf(chosen), ALL, "x")).toBe(48);
    expect(spread(treeOf(chosen), ALL, "x", 48)).toEqual([]);
  });
});

describe("a group", () => {
  const make = (file: DesignElements, ids: ReadonlyArray<string>, type: "group" | "frame") =>
    after(file, holdTogether(treeOf(file), ids, { id: "new", type, props: {} }, 1));

  it.each(["group", "frame"] as const)("holds what it takes where it is seen: %s", (type) => {
    const file = make(TURNED, ["in", "out"], type);
    const [before, tree] = [treeOf(TURNED), treeOf(file)];
    expect([file.get("in")!.parentId, file.get("out")!.parentId]).toEqual(["new", "new"]);
    for (const id of ["in", "out"]) expectPlace(at(tree, id), at(before, id));
  });

  it("names the version from before the batch for each element it changes", () => {
    const operations = holdTogether(
      treeOf(TURNED),
      ["in", "too"],
      { id: "new", type: "group", props: {} },
      1,
    );
    expect(
      operations.flatMap((operation) =>
        "expectedVersion" in operation ? [operation.expectedVersion] : [],
      ),
    ).toEqual(expect.arrayContaining([1]));
    expect(
      operations.every((each) => !("expectedVersion" in each) || each.expectedVersion === 1),
    ).toBe(true);
  });

  it("is taken apart where it was turned, and leaves nothing behind", () => {
    const grouped = make(TURNED, ["in", "too"], "group");
    const turned = after(grouped, turnAll(treeOf(grouped), ["new"], { x: 10, y: 10 }, 25));
    const file = after(turned, ungroup(treeOf(turned), ["new"], 1));
    expect(file.has("new")).toBe(false);
    expect(file.get("in")!.parentId).toBe("frame");
    for (const id of ["in", "too"]) expectPlace(at(treeOf(file), id), at(treeOf(turned), id));
  });

  it("goes with the last element it held", () => {
    const grouped = make(ROW, ["a", "b"], "group");
    expect(touched(deleteAll(treeOf(grouped), ["a", "b", "still"], 1))).toEqual(["new"]);
    expect(touched(deleteAll(treeOf(grouped), ["a"], 1))).toEqual(["a"]);
  });

  it("keeps the proportions of what it holds", () => {
    const file = fileOf(
      ["g", "page", "group", { x: 100, y: 100 }],
      ["one", "g", "rectangle", { ...box(0, 0), corners: { topLeft: 8 } }],
      ["two", "g", "text", { ...box(150, 50, 50, 50), fontSize: 20 }],
      ["set", "g", "group", { x: 20, y: 60, rotation: 45 }],
      ["deep", "set", "rectangle", { ...box(0, 0, 20, 20) }],
    );
    const bigger = resizeAll(
      treeOf(file),
      ["g"],
      { x: 1, y: 1 },
      { by: { x: 200, y: 100 }, keepsShape: false, snap: FREE },
    );
    const grown = after(file, bigger.operations);
    expect(grown.get("one")!.props).toMatchObject({
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      corners: { topLeft: 16 },
    });
    expect(grown.get("two")!.props).toMatchObject({ x: 300, y: 100, width: 100, fontSize: 40 });
    const [was, is] = [treeOf(file), treeOf(grown)];
    for (const id of ["one", "two", "deep"]) {
      const [one, other] = [at(was, id), at(is, id)];
      expectPlace(other, {
        middle: { x: 100 + 2 * (one.middle.x - 100), y: 100 + 2 * (one.middle.y - 100) },
        angle: one.angle,
        width: one.width * 2,
        height: one.height * 2,
      });
    }
    // By a number in the panel as well, from the top left corner.
    expect(after(file, scaleTo(was, ["g"], "x", 400)).get("two")!.props.x).toBe(300);
  });

  it("without a size of its own stays where it is while something in it changes", () => {
    const file = fileOf(
      ["g", "page", "group", { x: 300, y: 200, rotation: 40 }],
      ["one", "g", "rectangle", box(0, 0)],
      ["two", "g", "rectangle", box(150, 90)],
      ["three", "g", "ellipse", box(40, 200)],
    );
    const tree = treeOf(file);
    const by = { x: 80, y: 30 };
    const changes = [
      drag(file, ["two"], "two", by).operations,
      align(tree, ["one", "two"], "right"),
      deleteAll(tree, ["two"], 1),
      holdTogether(tree, ["two"], { id: "new", type: "frame", props: {} }, 1),
      resizeAll(tree, ["two"], { x: 1, y: 1 }, { by, keepsShape: false, snap: FREE }).operations,
    ];
    for (const operations of changes) {
      const now = treeOf(after(file, operations));
      expectPlace(at(now, "three"), at(tree, "three"));
    }
  });

  it("is not resized while something in it is locked", () => {
    const file = fileOf(
      ["g", "page", "group", { x: 0, y: 0 }],
      ["one", "g", "rectangle", box(0, 0)],
      ["two", "g", "rectangle", { ...box(200, 0), locked: true }],
    );
    expect(scaleTo(treeOf(file), ["g"], "x", 600)).toEqual([]);
  });

  it("takes every color and effect along when a group or several elements change size", () => {
    const cast = {
      order: "a0",
      kind: "shadow",
      x: 4,
      y: -6,
      blur: 10,
      spread: 2,
      color: "#000000",
    };
    const looks = (by: number) => ({
      corners: { topLeft: 8 * by, bottomRight: 3 * by },
      strokes: {
        thin: { order: "a0", color: "#112233", width: 2 * by, style: "dashed" },
        wide: { order: "a1", color: "#445566", width: 5 * by, align: "outside" },
      },
      effects: {
        cast: { ...cast, x: 4 * by, y: -6 * by, blur: 10 * by, spread: 2 * by },
        inner: { ...cast, kind: "inner-shadow", x: 0, y: by, blur: 3 * by, spread: 0 },
        soft: { order: "a2", kind: "blur", radius: 1.5 * by },
        glass: { order: "a3", kind: "background-blur", radius: 12 * by },
      },
      // Its points are shares of the box, so it follows without a change.
      fills: {
        fade: {
          order: "a0",
          kind: "linear",
          from: { x: 0, y: 0.25 },
          to: { x: 1, y: 0.75 },
          stops: { a: { at: 0, color: "#ff0000" }, b: { at: 1, color: "#0000ff80" } },
        },
      },
    });
    const file = fileOf(
      ["g", "page", "group", { effects: { cast } }],
      ["in", "g", "rectangle", { ...box(0, 0), ...looks(1) }],
      ["one", "page", "rectangle", { ...box(200, 0), ...looks(1) }],
      ["two", "page", "ellipse", box(400, 0)],
    );
    const grouped = after(file, scaleTo(treeOf(file), ["g"], "x", 200));
    expect(grouped.get("in")!.props).toMatchObject(looks(2));
    expect(grouped.get("g")!.props.effects).toEqual({
      cast: { ...cast, x: 8, y: -12, blur: 20, spread: 4 },
    });
    // From 300 units wide to 900.
    const several = after(file, scaleTo(treeOf(file), ["one", "two"], "x", 900));
    expect(several.get("one")!.props).toMatchObject(looks(3));
    expect(several.get("in")).toBe(file.get("in"));
  });

  it("turns around the middle of all that is chosen", () => {
    const tree = treeOf(ROW);
    const { middle } = placeAround(tree, outermost(tree, ["a", "b", "c"]))!;
    const file = after(ROW, turnAll(tree, ALL, middle, 180));
    const [one, now] = [at(tree, "a"), at(treeOf(file), "a")];
    expectPlace(now, {
      ...one,
      middle: { x: 2 * middle.x - one.middle.x, y: 2 * middle.y - one.middle.y },
      angle: 180,
    });
    expect(file.get("still")).toBe(ROW.get("still"));
  });
});

describe("the order and the settings", () => {
  const order = (file: DesignElements) => treeOf(file).top.map(({ element }) => element.id);

  it("brings elements to the front and sends them back in the order they have", () => {
    const front = after(ROW, stack(treeOf(ROW), ["a", "b"], "front"));
    expect(order(front)).toEqual(["c", "still", "a", "b"]);
    expect(stack(treeOf(front), ["a", "b"], "front")).toEqual([]);
    expect(order(after(front, stack(treeOf(front), ["still", "b"], "back")))).toEqual([
      "b",
      "c",
      "still",
      "a",
    ]);
  });

  it("locks all of them, then unlocks all of them", () => {
    const locked = after(ROW, toggleAll(treeOf(ROW), ALL, "locked"));
    expect(ALL.map((id) => locked.get(id)!.props.locked)).toEqual([true, true, true, true]);
    const free = after(locked, toggleAll(treeOf(locked), ALL, "locked"));
    expect(ALL.map((id) => free.get(id)!.props.locked)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("chooses all that is beside what is chosen", () => {
    expect(allBeside(treeOf(ROW), [])).toEqual(["a", "b", "c"]);
    expect(allBeside(treeOf(TURNED), ["in"])).toEqual(["in", "too"]);
  });
});
