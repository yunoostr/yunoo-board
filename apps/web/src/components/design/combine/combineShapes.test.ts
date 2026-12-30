import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import type { DesignOperation } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { fileOf, treeOf } from "../../../../test/designFile";
import { holdTogether, resizeAll, turnAll, ungroup } from "../designArrange";
import { copyDesign, pasteDesign } from "../designClipboard";
import { nodesAt, outlinePlace, pickedNode } from "../designTree";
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
      nodesAt(tree.top, { x, y }, 1, () => isEntered).map(({ element }) => element.id);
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
