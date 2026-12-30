import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import type { DesignOperation } from "@yunoo/contracts";
import { showComponent } from "@yunoo/shared/designCopies";
import { describe, expect, it } from "vite-plus/test";

import { type Drawn, fileOf, treeOf } from "../../../../test/designFile";
import { holdTogether, resizeAll, turnAll, ungroup } from "../designArrange";
import { detach, makeComponent, ownOperations } from "../copies/designCopies";
import { addState } from "../copies/designStates";
import { copyDesign, pasteDesign } from "../designClipboard";
import { designTree, nodesAt, outlinePlace, pickedNode } from "../designTree";
import { asDrawn, nodeAt } from "./combinedNode";
import {
  canCombine,
  combine,
  combinedEachWay,
  drawnAlone,
  flatten,
  flattenProblem,
  previewed,
} from "./combineShapes";

const after = (file: DesignElements, operations: ReadonlyArray<DesignOperation>) =>
  withDesignOperations(file, operations);
const fills = (color: string) => ({ base: { order: "a0", kind: "solid", color } });
const SUN = { x: 0, y: 0, width: 100, height: 100, fills: fills("#ff8800"), opacity: 0.5 };
const FILE = fileOf(
  ["sun", "page", "rectangle", SUN],
  ["wave", "page", "rectangle", { x: 50, y: 50, width: 100, height: 100, fills: fills("#0000ff") }],
  ["word", "page", "text", { x: 0, y: 300 }],
);
const SHAPES = ["sun", "wave"];
const cut = after(FILE, combine(treeOf(FILE), SHAPES, { id: "one", operation: "subtract" }, 0));
const nodeOf = (file: DesignElements, id = "one") => treeOf(file).nodes.get(id)!;
const dataOf = (file: DesignElements) => nodeOf(file).combined!.node.element.props.data;

describe("a combination", () => {
  it("takes shapes only, several of them, that a hand may change", () => {
    const tree = treeOf(FILE);
    expect(canCombine(tree, SHAPES)).toBe(true);
    expect(canCombine(tree, ["sun"])).toBe(false);
    expect(canCombine(tree, ["sun", "word"])).toBe(false);
    expect(combine(tree, ["sun", "word"], { id: "no", operation: "unite" }, 0)).toEqual([]);
    const locked = after(FILE, [
      { type: "update", id: FILE.get("sun")!.id, expectedVersion: 1, props: { locked: true } },
    ]);
    expect(canCombine(treeOf(locked), SHAPES)).toBe(false);
  });

  it("looks like the shape at the back, and leaves each shape as it was", () => {
    expect(cut.get("one")!.props).toMatchObject({ fills: SUN.fills, opacity: 0.5 });
    expect(cut.get("wave")!.props.fills).toEqual(fills("#0000ff"));
    for (const id of SHAPES) {
      expect(outlinePlace(treeOf(cut), nodeOf(cut, id))).toEqual(
        outlinePlace(treeOf(FILE), nodeOf(FILE, id)),
      );
    }
    expect(dataOf(cut)).toBe("M100,50L100,0L0,0L0,100L50,100L50,50Z");
  });

  it("shows each way before one is chosen", () => {
    const ways = combinedEachWay(previewed(treeOf(FILE), SHAPES)!);
    expect(ways.map(({ bounds }) => bounds?.width)).toEqual([150, 100, 50, 150]);
  });

  it("follows a shape that moves, and only then is worked out again", () => {
    const before = nodeOf(cut).combined!.result;
    const elsewhere = after(cut, [
      { type: "update", id: cut.get("one")!.id, expectedVersion: 1, props: { x: 400 } },
    ]);
    expect(nodeOf(elsewhere).combined!.result).toBe(before);
    const wave = cut.get("wave")!;
    const moved = after(cut, [
      { type: "update", id: wave.id, expectedVersion: wave.version, props: { x: 80, y: 80 } },
    ]);
    expect(dataOf(moved)).toContain("80,80");
  });

  it("has the edges of what it shows, and is caught there only until one enters it", () => {
    expect(nodeOf(cut).outline).toMatchObject({ x: 0, y: 0, width: 100, height: 100 });
    const tree = treeOf(cut);
    const at = (x: number, y: number, isEntered = false) =>
      nodesAt(tree.top, { x, y }, 1, { isOpen: () => isEntered }).map(({ element }) => element.id);
    expect(at(20, 20)).toEqual(["one", "sun"]);
    expect(at(120, 120)).toEqual([]);
    expect(at(120, 120, true)).toEqual(["one", "wave"]);
    const under = nodesAt(tree.top, { x: 20, y: 20 }, 1);
    expect(pickedNode(tree, under, [])!.element.id).toBe("one");
    expect(pickedNode(tree, under, ["wave"])!.element.id).toBe("sun");
  });

  it("is drawn larger with its shapes, and turned around its middle", () => {
    const snap = { reach: 0, seen: { x: 0, y: 0, width: 0, height: 0 } };
    const by = { x: 100, y: 100 };
    const { operations } = resizeAll(
      treeOf(cut),
      ["one"],
      { x: 1, y: 1 },
      {
        by,
        keepsShape: false,
        snap,
      },
    );
    expect(nodeOf(after(cut, operations)).outline).toMatchObject({ width: 200, height: 200 });
    const { middle } = outlinePlace(treeOf(cut), nodeOf(cut));
    const turned = treeOf(after(cut, turnAll(treeOf(cut), ["one"], middle, 90)));
    const place = outlinePlace(turned, turned.nodes.get("one")!);
    expect(place.middle.x).toBeCloseTo(middle.x, 2);
    expect(place.middle.y).toBeCloseTo(middle.y, 2);
  });

  it("gives its shapes back, and holds no group of them", () => {
    const free = after(cut, ungroup(treeOf(cut), ["one"], 99));
    expect(free.has("one")).toBe(false);
    for (const id of SHAPES) expect(free.get(id)!.props).toEqual(FILE.get(id)!.props);
    const made = { id: "group", type: "group", props: {} } as const;
    expect(holdTogether(treeOf(cut), SHAPES, made, 99)).toEqual([]);
  });

  it("keeps its drawing with it wherever it is shown", () => {
    const node = nodeOf(cut);
    const there = nodeAt(node, { ...node.box, x: node.box.x + 30, y: node.box.y - 5 });
    expect(asDrawn(there).box).toMatchObject({ x: 30, y: -5, width: 100, height: 100 });
  });
});

describe("flattening", () => {
  it("leaves one path that looks the same, at the same place among the others", () => {
    const turned = after(cut, turnAll(treeOf(cut), ["one"], { x: 10, y: 20 }, 33));
    const before = nodeOf(turned);
    const flat = after(turned, flatten(treeOf(turned), before, "path", 99));
    expect([...flat.keys()].toSorted()).toEqual(["page", "path", "word"]);
    const node = nodeOf(flat, "path");
    const { id: _, order: __, version: ___, ...drawn } = before.combined!.node.element;
    expect(flat.get("path")).toMatchObject(drawn);
    expect(node.box).toEqual(before.combined!.node.box);
    expect(treeOf(flat).top.map(({ element }) => element.id)).toEqual(["path", "word"]);
  });

  it("is refused where nothing is left, and changes nothing", () => {
    const far = fileOf(
      ["one", "page", "combination", { operation: "intersect", fills: fills("#123456") }],
      ["a", "one", "rectangle", { x: 0, y: 0, width: 10, height: 10 }],
      ["b", "one", "rectangle", { x: 90, y: 0, width: 10, height: 10 }],
    );
    const node = nodeOf(far);
    expect(flattenProblem(node)).toBe("empty");
    expect(flatten(treeOf(far), node, "path", 99)).toEqual([]);
    // It can still be found where its shapes are.
    expect(node.outline).toMatchObject({ x: 0, y: 0, width: 100, height: 10 });
  });

  it("is refused for shapes that could not be combined", () => {
    const circle = { width: 50, height: 50 };
    const many = fileOf(
      ["one", "page", "combination", {}],
      ...Array.from({ length: 60 }, (_, index) => [`c${index}`, "one", "ellipse", circle] as const),
    );
    expect(flattenProblem(nodeOf(many))).toBe("failed");
    expect(nodeOf(many).outline).toMatchObject(circle);
  });
});

describe("in a component", () => {
  const own = fills("#00aa55");
  const inFrame = (id: string, x: number) =>
    [
      id,
      "one",
      "rectangle",
      { x, y: 0, width: 100, height: 100, fills: fills("#ff8800") },
    ] as const;
  const file = fileOf(
    ["card", "page", "frame", { x: 0, y: 0, width: 300, height: 200, role: "component" }],
    ["one", "card", "combination", { operation: "unite", fills: fills("#ff8800") }],
    inFrame("sun", 0),
    inFrame("wave", 50),
    ["mug", "page", "instance", { component: "card", x: 400, overrides: { one: { fills: own } } }],
    ["cup", "page", "instance", { component: "card", x: 800 }],
  );
  const drawnIn = (elements: DesignElements, id: string) =>
    nodeOf(elements, id).combined!.node.element.props;

  it("is drawn in each copy, worked out once, with the colors of that copy", () => {
    expect(drawnIn(file, "mug/one")).toMatchObject({ data: drawnIn(file, "one").data, fills: own });
    const result = nodeOf(file, "mug/one").combined!.result;
    expect(nodeOf(file, "cup/one").combined!.result).toBe(result);
    const wave = file.get("wave")!;
    const moved = after(file, [
      { type: "update", id: wave.id, expectedVersion: 1, props: { x: 90 } },
    ]);
    expect(nodeOf(moved, "mug/one").combined!.result.bounds).toMatchObject({ width: 190 });
  });

  it("is changed in the component only, but for its colors", () => {
    const tree = treeOf(file);
    expect(canCombine(tree, ["mug/sun", "mug/wave"])).toBe(false);
    const part = nodeOf(file, "cup/one");
    const changed = (operation: DesignOperation) => ownOperations(file, [operation]);
    const update = { type: "update", id: part.element.id, expectedVersion: 1 } as const;
    expect(changed({ ...update, props: { operation: "exclude" } })).toEqual([]);
    expect(changed({ ...update, props: { fills: own } })).toMatchObject([{ id: "cup" }]);
  });

  it("keeps the colors of a copy when it becomes a path", () => {
    const flat = after(file, flatten(treeOf(file), nodeOf(file), "path", 99));
    const { data } = drawnIn(file, "one");
    expect(nodeOf(flat, "mug/one").element).toMatchObject({
      type: "path",
      props: { data, fills: own },
    });
    expect(nodeOf(flat, "cup/one").element.props).toMatchObject({ data, fills: fills("#ff8800") });
    // Outside of a component, nothing says what copies call it.
    const alone = after(cut, flatten(treeOf(cut), nodeOf(cut), "path", 99));
    expect(alone.get("path")!.props).not.toHaveProperty("part");
  });

  it("is the same part in every state, whichever state a copy shows", () => {
    const names = { first: "Normal", next: (count: number) => `State ${count}` };
    const { operations, id } = addState(file, treeOf(file), file.get("card")!, names, 99)!;
    const states = after(file, operations);
    const second = [...states.values()].find(({ parentId }) => parentId === id)!;
    expect(second).toMatchObject({ type: "combination", props: { part: "one" } });
    // The second state cuts one shape out of the other.
    const changed = after(states, [
      { type: "update", id: second.id, expectedVersion: 1, props: { operation: "subtract" } },
    ]);
    const show = (elements: DesignElements) => {
      const mug = elements.get("mug")!;
      const props = showComponent(elements, mug, id);
      return after(elements, [{ type: "update", id: mug.id, expectedVersion: mug.version, props }]);
    };
    expect(drawnIn(changed, "mug/one")).toMatchObject({ width: 150, fills: own });
    expect(drawnIn(show(changed), "mug/one")).toMatchObject({ width: 50, fills: own });
    // Flat in one state alone, it is still the same part.
    const node = treeOf(changed).nodes.get(second.id)!;
    const flat = show(after(changed, flatten(treeOf(changed), node, "path", 99)));
    expect(nodeOf(flat, "mug/one").element).toMatchObject({
      type: "path",
      props: { width: 50, fills: own },
    });
  });

  it("stays one when a copy is detached", () => {
    const { operations } = detach(file, file.get("mug")!, 99);
    const tree = treeOf(after(file, operations));
    const [loose] = [...tree.nodes.values()].filter(
      ({ element }) =>
        element.type === "combination" && element.id !== "one" && !element.id.includes("/"),
    );
    expect(loose!.combined!.node.element.props).toMatchObject({
      data: drawnIn(file, "one").data,
      fills: own,
    });
  });

  it("takes no component among its shapes, and becomes one with all of them", () => {
    expect(canCombine(treeOf(file), ["card", "mug"])).toBe(false);
    expect(makeComponent(treeOf(cut), ["sun"], "Sun", 99)).toBeNull();
    const { operations, id } = makeComponent(treeOf(cut), ["one"], "Moon", 99)!;
    const made = after(cut, operations);
    expect(made.get("one")!.parentId).toBe(id);
    expect(dataOf(made)).toBe(dataOf(cut));
  });
});

it("is copied whole, and put down as a path where the server knows no combination", () => {
  const tree = treeOf(cut);
  const copied = copyDesign(tree, cut, ["one"])!;
  // An app from before would show it as nothing.
  expect(copied.format).toBe(4);
  const elsewhere = fileOf();
  const { operations, ids } = pasteDesign(treeOf(elsewhere), copied, { x: 500, y: 500 });
  const whole = after(elsewhere, operations);
  expect(nodeOf(whole, ids[0]).children).toHaveLength(2);
  const alone = after(elsewhere, drawnAlone(treeOf(elsewhere), operations));
  expect([...alone.values()].map(({ type }) => type)).toEqual(["page", "path"]);
  expect(nodeOf(alone, ids[0]).box).toEqual(nodeOf(whole, ids[0]).combined!.node.box);
  expect(drawnAlone(tree, [])).toEqual([]);
});

it("combines a large page in several goes, and none of its icons stays wrong", () => {
  const icons = Array.from({ length: 1_500 }, (_, index): Array<Drawn> => {
    const id = `icon${index}`;
    return [
      [id, "page", "combination", { operation: "subtract", x: index * 200 }],
      // Each of its own size: the same ones are worked out once.
      [`${id}-back`, id, "ellipse", { width: 100 + index / 100, height: 100 }],
      ...[1, 2, 3, 4].map((at): Drawn => [
        `${id}-${at}`,
        id,
        "rectangle",
        { x: at * 20, y: at * 20, width: 100, height: 100 },
      ]),
    ];
  });
  const file: DesignElements = new Map(
    [...fileOf(...icons.flat())].map(([id, element], index) => [
      id,
      { ...element, order: `a${String(index).padStart(5, "0")}` },
    ]),
  );
  const go = () => {
    let left = 400;
    return designTree(file, "page", 0, () => left-- <= 0);
  };
  const first = go();
  expect(first.isPending).toBe(true);
  // Its shapes are drawn as they are until its turn comes, and it cannot be flattened yet.
  const last = first.nodes.get("icon1499")!;
  expect(asDrawn(last)).toMatchObject({ element: { type: "group" }, box: { x: 299_800 } });
  expect(asDrawn(last).children).toHaveLength(5);
  expect(flattenProblem(last)).toBe("pending");
  const under = nodesAt(first.top, { x: 299_810, y: 50 }, 1);
  expect(under.map(({ element }) => element.id)).toEqual(["icon1499", "icon1499-back"]);
  expect(nodesAt(first.top, { x: 299_975, y: 5 }, 1)).toEqual([]);
  expect(flatten(first, last, "flat", 0)).toEqual([]);
  let tree = first;
  for (let index = 0; index < 3; index++) tree = go();
  expect(tree.isPending).toBe(false);
  for (const node of tree.top) {
    expect(asDrawn(node).element.type).toBe("path");
    expect(node.combined!.result.path).toEqual(combinedEachWay(node)[1]!.path);
  }
  // Done once and for all: the first go has nothing left to do.
  expect(designTree(file, "page", 0, () => true).top).toEqual(tree.top);
});
