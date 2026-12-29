import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import { DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { draw, placeAt, resize } from "./designChanges";
import {
  type DesignPlace,
  lineEndAt,
  lineEnds,
  minus,
  movedPlace,
  plus,
  turned,
  turnedPlace,
} from "./designGeometry";
import { type DesignTree, designTree, holderAt, nodesAt, pickedNode, placeOf } from "./designTree";

type Drawn = readonly [id: string, parentId: string | null, type: string, props: DesignProps];
const fileOf = (...drawn: ReadonlyArray<Drawn>): DesignElements =>
  new Map(
    [["page", null, "page", {}] as Drawn, ...drawn].map(([id, parentId, type, props], index) => [
      id,
      {
        id: DesignElementId.make(id),
        parentId: parentId === null ? null : DesignElementId.make(parentId),
        order: `a${index}`,
        type,
        version: 1,
        props,
      },
    ]),
  );
const treeOf = (elements: DesignElements) => designTree(elements, "page", 0);
const at = (tree: DesignTree, id: string) => placeOf(tree, tree.nodes.get(id)!);
/** Where a corner of the element is on the page, as -1 or 1 on each axis. */
const cornerOf = ({ middle, angle, width, height }: DesignPlace, x: number, y: number) =>
  plus(middle, turned({ x: (x * width) / 2, y: (y * height) / 2 }, angle));
const expectSame = (one: { x: number; y: number }, other: { x: number; y: number }) => {
  expect(one.x).toBeCloseTo(other.x, 1);
  expect(one.y).toBeCloseTo(other.y, 1);
};

/** A turned shape in a turned frame: each step below has to undo both. */
const TURNED = fileOf(
  ["frame", "page", "frame", { x: 100, y: 50, width: 400, height: 300, rotation: 30 }],
  ["shape", "frame", "rectangle", { x: 40, y: 60, width: 120, height: 80, rotation: -75 }],
  ["other", "page", "frame", { x: 900, y: 0, width: 300, height: 300, rotation: -20 }],
);

describe("resize", () => {
  it.each([
    { x: 1, y: 1 },
    { x: -1, y: -1 },
    { x: 1, y: -1 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
  ] as const)("keeps the side opposite $x,$y still in a turned frame", (handle) => {
    const tree = treeOf(TURNED);
    const before = at(tree, "shape");
    // Out along the handle's own direction.
    const by = turned({ x: handle.x * 33, y: handle.y * 21 }, before.angle);
    const after = at(
      treeOf(withDesignOperations(TURNED, resize(tree, "shape", before, handle, by, false))),
      "shape",
    );
    expect([after.width, after.height]).toEqual([
      120 + 33 * Math.abs(handle.x),
      80 + 21 * Math.abs(handle.y),
    ]);
    expectSame(cornerOf(after, -handle.x, -handle.y), cornerOf(before, -handle.x, -handle.y));
  });

  it("keeps the shape of the element, and grows the other way past its opposite side", () => {
    const file = fileOf(["a", "page", "rectangle", { x: 10, y: 10, width: 100, height: 50 }]);
    const tree = treeOf(file);
    const dragged = (by: { x: number; y: number }, keeps: boolean) =>
      withDesignOperations(file, resize(tree, "a", at(tree, "a"), { x: 1, y: 1 }, by, keeps)).get(
        "a",
      )!.props;
    expect(dragged({ x: 100, y: 3 }, true)).toEqual({ x: 10, y: 10, width: 200, height: 100 });
    expect(dragged({ x: -130, y: 0 }, false)).toEqual({ x: -20, y: 10, width: 30, height: 50 });
  });

  it("writes the points of a path again for its new size", () => {
    const file = fileOf([
      "a",
      "page",
      "path",
      { x: 0, y: 0, width: 10, height: 10, data: "M0 0L10,10-5.5C1 2 3 4 5 6Z" },
    ]);
    const tree = treeOf(file);
    const operations = resize(tree, "a", at(tree, "a"), { x: 1, y: 1 }, { x: 10, y: 20 }, false);
    expect(withDesignOperations(file, operations).get("a")!.props.data).toBe(
      "M0 0L20,30 -11C3 4 9 8 15 12Z",
    );
  });
});

describe("placeAt", () => {
  it("leaves an element where it is on the page when another frame takes it", () => {
    const tree = treeOf(TURNED);
    const place = movedPlace(at(tree, "shape"), { x: 700.4, y: 20 }, false);
    const operations = placeAt(tree, "shape", place, "other");
    expect(operations.map(({ type }) => type)).toEqual(["move", "update"]);
    const after = treeOf(withDesignOperations(TURNED, operations));
    expect(after.nodes.get("shape")!.element.parentId).toBe("other");
    expectSame(at(after, "shape").middle, place.middle);
    expect(((at(after, "shape").angle % 360) + 360) % 360).toBeCloseTo(
      (place.angle + 360) % 360,
      3,
    );
  });

  it("changes nothing for an element put back, or gone meanwhile", () => {
    const tree = treeOf(TURNED);
    expect(placeAt(tree, "shape", at(tree, "shape"), "frame")).toEqual([]);
    expect(placeAt(tree, "gone", at(tree, "shape"), "frame")).toEqual([]);
    expect(placeAt(tree, "shape", at(tree, "shape"), "gone")).toEqual([]);
  });
});

describe("turnedPlace", () => {
  it("follows the pointer around the middle, by steps of 15 degrees when straight", () => {
    const place: DesignPlace = { middle: { x: 10, y: 10 }, angle: 5, width: 20, height: 20 };
    const right = { x: 110, y: 10 };
    const lower = plus(place.middle, turned({ x: 60, y: 0 }, 42));
    expect(turnedPlace(place, right, lower, false).angle).toBeCloseTo(47);
    expect(turnedPlace(place, right, lower, true).angle).toBe(45);
  });
});

describe("draw", () => {
  it("draws a line from one point to the other in a turned frame", () => {
    const tree = treeOf(TURNED);
    const [from, to] = [
      { x: 250, y: 200 },
      { x: 180, y: 260 },
    ];
    const operations = draw(tree, "frame", {
      tool: "arrow",
      id: "line",
      from,
      to,
      regular: false,
    });
    const ends = lineEnds(at(treeOf(withDesignOperations(TURNED, operations)), "line"));
    expectSame(ends.start, from);
    expectSame(ends.end, to);
  });

  it("keeps a straight line to steps of 45 degrees", () => {
    const from = { x: 10, y: 10 };
    expect(lineEndAt(from, { x: 90, y: 20 }, true)).toEqual({ x: 90, y: 10 });
    expect(minus(lineEndAt(from, { x: -40, y: 52 }, true), from)).toEqual({ x: -50, y: 50 });
  });
});

describe("nodesAt", () => {
  const file = fileOf(
    ["frame", "page", "frame", { x: 0, y: 0, width: 200, height: 200 }],
    ["ball", "frame", "ellipse", { x: 150, y: 50, width: 100, height: 100 }],
    ["line", "frame", "line", { x: 20, y: 100, width: 100, rotation: 90 }],
    ["group", "page", "group", { x: 300, y: 0 }],
    ["one", "group", "rectangle", { x: 0, y: 0, width: 50, height: 50 }],
    ["two", "group", "rectangle", { x: 100, y: 0, width: 50, height: 50 }],
  );
  const tree = treeOf(file);
  const pick = (x: number, y: number, selected: string | null = null) =>
    pickedNode(tree, nodesAt(tree.top, { x, y }, 5), selected)?.element.id ?? null;

  it("finds what is drawn there, and not its box or what the frame cuts", () => {
    expect(pick(190, 100)).toBe("ball");
    expect(pick(152, 52)).toBe("frame");
    expect(pick(220, 100)).toBeNull();
    // Upright through its middle, and too thin to be aimed at.
    expect(pick(73, 60)).toBe("line");
    expect(pick(80, 60)).toBe("frame");
  });

  it("takes a group as one until something in it is picked", () => {
    expect(pick(310, 10)).toBe("group");
    expect(pick(375, 10)).toBeNull();
    expect(pick(410, 10, "one")).toBe("two");
  });

  it("puts what is laid down into the frame that is there", () => {
    expect(holderAt(tree, { x: 190, y: 100 })).toBe("frame");
    expect(holderAt(tree, { x: 190, y: 100 }, "frame")).toBe("page");
    expect(holderAt(tree, { x: 310, y: 10 })).toBe("page");
  });
});
