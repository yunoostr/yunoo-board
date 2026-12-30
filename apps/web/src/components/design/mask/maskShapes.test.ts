import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import { DesignElementId, type DesignOperation } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { at, fileOf, treeOf } from "../../../../test/designFile";
import { drawnAlone } from "../combine/combineShapes";
import { ungroup } from "../designArrange";
import { nodesAt } from "../designTree";
import { canMask, mask } from "./maskShapes";

const after = (file: DesignElements, operations: ReadonlyArray<DesignOperation>) =>
  withDesignOperations(file, operations);
const FILE = fileOf(
  ["photo", "page", "image", { x: 0, y: 0, width: 300, height: 200 }],
  ["old", "page", "rectangle", { x: 200, y: 100, width: 50, height: 50, cuts: true }],
  ["round", "page", "ellipse", { x: 50, y: 50, width: 100, height: 100, rotation: 30 }],
  ["word", "page", "text", { x: 0, y: 300, width: 40, height: 20 }],
);
const cut = after(FILE, mask(treeOf(FILE), ["photo", "old", "round"], "mask", 1));
const idsAt = (file: DesignElements, x: number, y: number, chosen: ReadonlyArray<string> = []) =>
  nodesAt(
    treeOf(file).top,
    { x, y },
    1,
    () => false,
    (id) => chosen.includes(id),
  ).map(({ element }) => element.id);

it("takes several elements with a shape among them", () => {
  const tree = treeOf(FILE);
  expect(canMask(tree, ["photo", "round"])).toBe(true);
  expect(canMask(tree, ["round"])).toBe(false);
  expect(canMask(tree, ["photo", "word"])).toBe(false);
  expect(mask(tree, ["photo", "word"], "no", 1)).toEqual([]);
});

it("is as large as the shape in front, whatever cut before", () => {
  const node = treeOf(cut).nodes.get("mask")!;
  expect(node.mask?.shape).toBe("round");
  expect(cut.get("old")!.props.cuts).toBeUndefined();
  // Curves are not quite a circle: a turned one is a hundredth larger.
  for (const [key, value] of Object.entries({ x: 50, y: 50, width: 100, height: 100 })) {
    expect(node.extent[key as "x"]).toBeCloseTo(value, 1);
  }
});

it("is under the pointer inside its shape only, and the shape once it is chosen", () => {
  expect(idsAt(cut, 100, 100)).toEqual(["mask", "photo"]);
  expect(idsAt(cut, 100, 100, ["round"])).toEqual(["mask", "round"]);
  // The photo goes on there, and is not seen.
  expect(idsAt(cut, 250, 20)).toEqual([]);
  expect(idsAt(cut, 53, 53)).toEqual([]);
});

it("gives everything back where it was", () => {
  const back = after(cut, ungroup(treeOf(cut), ["mask"], 2));
  expect(back.has("mask")).toBe(false);
  for (const id of ["photo", "old", "round"]) {
    const [was, is] = [at(treeOf(FILE), id), at(treeOf(back), id)];
    expect(is.middle.x).toBeCloseTo(was.middle.x, 2);
    expect(is.middle.y).toBeCloseTo(was.middle.y, 2);
    expect(is).toMatchObject({ width: was.width, height: was.height, angle: was.angle });
  }
});

it("cuts in the copies of a component too, and is changed in the component only", () => {
  const file = fileOf(
    ["card", "page", "frame", { width: 300, height: 200, role: "component" }],
    ["m", "card", "mask", {}],
    ["photo", "m", "image", { x: 0, y: 0, width: 300, height: 200 }],
    ["round", "m", "ellipse", { x: 50, y: 50, width: 100, height: 100, cuts: true }],
    ["mug", "page", "instance", { component: "card", x: 400 }],
    ["cup", "page", "instance", { component: "card", x: 800 }],
  );
  const { nodes } = treeOf(file);
  expect(nodes.get("mug/m")!.mask).toMatchObject({
    shape: "mug/round",
    d: nodes.get("m")!.mask!.d,
  });
  // Worked out once for all of them.
  expect(nodes.get("cup/m")!.mask!.path).toBe(nodes.get("mug/m")!.mask!.path);
  expect(canMask(treeOf(file), ["mug/photo", "mug/round"])).toBe(false);
  // A copy can be cut like anything else.
  const both = fileOf(
    ["card", "page", "frame", { width: 300, height: 200, role: "component" }],
    ["mug", "page", "instance", { component: "card", x: 400 }],
    ["round", "page", "ellipse", { x: 450, y: 50, width: 100, height: 100 }],
  );
  const made = after(both, mask(treeOf(both), ["mug", "round"], "mask", 1));
  expect(made.get("mug")).toMatchObject({ type: "instance", parentId: "mask" });
  expect(treeOf(made).nodes.get("mask")!.extent).toMatchObject({ width: 100, height: 100 });
});

it("puts a group down on a server that knows no mask, without its settings", () => {
  const create = (id: string, parentId: string, type: string, props = {}): DesignOperation => ({
    type: "create",
    id: DesignElementId.make(id),
    parentId: DesignElementId.make(parentId),
    order: "a0",
    elementType: type,
    props,
  });
  const line = { order: "a0", color: "#000000", width: 4 };
  const sent = drawnAlone(treeOf(FILE), [
    create("m", "page", "mask"),
    create("s", "m", "star", { width: 10, cuts: true }),
    create("p", "m", "path", { strokes: { base: { ...line, isRound: true } } }),
  ]);
  expect(sent).toMatchObject([
    { elementType: "group" },
    { props: { width: 10 } },
    { props: { strokes: { base: line } } },
  ]);
  expect(JSON.stringify(sent)).not.toMatch(/cuts|isRound/);
});
