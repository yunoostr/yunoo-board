import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import { DesignElementId, type DesignOperation, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type DesignTree, designTree, placeOf } from "../designTree";
import {
  foundIn,
  layerRows,
  layerSpotAt,
  type LayerStep,
  layerStepTo,
  moveLayer,
} from "./layerRows";

type Drawn = readonly [id: string, parentId: string | null, type: string, props?: DesignProps];
/** Each one in front of those before it. */
const fileOf = (...drawn: ReadonlyArray<Drawn>): DesignElements =>
  new Map(
    [["page", null, "page"] as Drawn, ...drawn].map(([id, parentId, type, props = {}], index) => [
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
const box = (x: number, y: number, more: DesignProps = {}) => ({
  x,
  y,
  width: 100,
  height: 60,
  ...more,
});
const rowsOf = (tree: DesignTree, open: ReadonlyArray<string> = [], query = "") =>
  layerRows(tree, new Set(open), query, ({ element }) => String(element.props.name ?? element.id));

const FILE = fileOf(
  ["home", "page", "frame", box(0, 0, { width: 400, height: 400 })],
  ["title", "home", "text", { name: "Été à la plage" }],
  ["card", "home", "frame", box(20, 20)],
  ["photo", "card", "rectangle", box(5, 5)],
  ["map", "page", "frame", box(500, 0, { width: 400, height: 400, rotation: 30 })],
);
const TREE = treeOf(FILE);

describe("layerRows", () => {
  it("lists what is in front first, and what only the open ones hold", () => {
    const seen = (...open: ReadonlyArray<string>) =>
      rowsOf(TREE, open).map(({ id, level, position, count, isOpen }) => [
        id,
        level,
        `${position}/${count}`,
        isOpen,
      ]);
    expect(seen()).toEqual([
      ["map", 1, "1/2", null],
      ["home", 1, "2/2", false],
    ]);
    expect(seen("home", "card")).toEqual([
      ["map", 1, "1/2", null],
      ["home", 1, "2/2", true],
      ["card", 2, "1/2", true],
      ["photo", 3, "1/1", null],
      ["title", 2, "2/2", null],
    ]);
  });

  it("keeps the holders of what a search finds, opened", () => {
    const found = (query: string) =>
      rowsOf(TREE, [], query).map(({ id, found: part }) => [id, part]);
    expect(found("ete")).toEqual([
      ["home", null],
      ["title", [0, 3]],
    ]);
    expect(found("photo")).toEqual([
      ["home", null],
      ["card", null],
      ["photo", [0, 5]],
    ]);
    expect(found("nowhere")).toEqual([]);
  });

  it("says what is locked or hidden by what holds it", () => {
    const tree = treeOf(
      fileOf(
        ["out", "page", "frame", { locked: true, hidden: true }],
        ["in", "out", "rectangle", {}],
      ),
    );
    const rows = rowsOf(tree, ["out"]);
    expect(rows.map((row) => [row.id, row.isLocked, row.isHidden])).toEqual([
      ["out", true, true],
      ["in", true, true],
    ]);
  });
});

describe("foundIn", () => {
  it.each([
    ["40 min, Retour avant 16 h", "retour", "Retour"],
    ["L'île Verte", "ile", "île"],
    // The same letter, with its accent written on its own.
    ["L'i\u0302le Verte", "île", "i\u0302le"],
    ["Été", " ÉTÉ ", "Été"],
    ["😀 Phare", "phare", "Phare"],
  ])("finds in “%s” what “%s” looks for", (name, query, part) => {
    expect(name.slice(...foundIn(name, query)!)).toBe(part);
  });
  it("finds nothing for an empty search", () => expect(foundIn("Phare", "  ")).toBeNull());
});

describe("layerSpotAt", () => {
  // map, home, card, photo, title
  const rows = rowsOf(TREE, ["home", "card"]);
  const spot = (id: string, at: number, level = 1) => {
    const found = layerSpotAt(TREE, rows, id, at, level);
    return found === null ? null : [found.holder, found.behind, found.level];
  };
  it.each([
    ["the middle of a frame goes into it, in front", "title", 0.5, 1, ["map", null, 2]],
    ["above the first row", "title", 0.1, 1, ["page", null, 1]],
    ["under an open one goes in front of what it holds", "map", 1.9, 1, ["home", null, 2]],
    ["between two rows of the same holder", "title", 2.1, 2, ["home", null, 2]],
    ["at the end of an open one, by the level: in it", "title", 3.9, 3, ["card", "photo", 3]],
    ["at the end of an open one, by the level: after it", "photo", 3.9, 2, ["home", "card", 2]],
    ["past the last row", "photo", 9, 1, ["page", "home", 1]],
    ["the middle of what holds nothing is its edges", "map", 4.6, 2, ["home", "title", 2]],
  ] as const)("%s", (_what, id, at, level, expected) => {
    expect(spot(id, at, level)).toEqual(expected);
  });
  it("has none in itself, in what it holds, nor where it already is", () => {
    expect(spot("home", 2.5)).toBeNull();
    expect(spot("home", 1.9)).toBeNull();
    expect(spot("photo", 3.9, 3)).toBeNull();
  });
  it("has none in what is locked", () => {
    const tree = treeOf(
      fileOf(
        ["held", "page", "frame", { locked: true }],
        ["in", "held", "rectangle"],
        ["free", "page", "rectangle"],
      ),
    );
    const all = rowsOf(tree, ["held"]);
    // free, held, in
    expect(layerSpotAt(tree, all, "free", 1.9, 2)).toBeNull();
    // Its middle counts as its edge: nothing goes in.
    expect(layerSpotAt(tree, all, "free", 1.5, 1)).toBeNull();
    expect(moveLayer(tree, "free", { holder: "held", behind: null })).toEqual([]);
    expect(moveLayer(tree, "in", { holder: "page", behind: null })).toEqual([]);
  });
});

const after = (elements: DesignElements, operations: ReadonlyArray<DesignOperation>) =>
  treeOf(withDesignOperations(elements, operations));
const idsIn = (tree: DesignTree, holder: string) =>
  (holder === "page" ? tree.top : tree.nodes.get(holder)!.children).map(
    ({ element }) => element.id,
  );
/** What is seen of an element on the page. */
const placeIn = (tree: DesignTree, id: string) => {
  const { middle, angle, width, height } = placeOf(tree, tree.nodes.get(id)!);
  return [middle.x, middle.y, angle, width, height];
};
const expectStill = (before: DesignTree, now: DesignTree) => {
  for (const id of before.nodes.keys()) {
    // A group is as large as what it holds: its content is what is seen.
    if (before.nodes.get(id)!.element.type === "group") continue;
    placeIn(now, id).forEach((value, index) =>
      expect(value, `${id} ${index}`).toBeCloseTo(placeIn(before, id)[index]!, 1),
    );
  }
};

describe("moveLayer", () => {
  it("changes the order alone in the same holder", () => {
    const operations = moveLayer(TREE, "title", { holder: "home", behind: null });
    expect(operations.map(({ type }) => type)).toEqual(["move"]);
    expect(idsIn(after(FILE, operations), "home")).toEqual(["card", "title"]);
  });

  it("does nothing for a layer that is there already", () => {
    expect(moveLayer(TREE, "card", { holder: "home", behind: null })).toEqual([]);
    expect(moveLayer(TREE, "card", { holder: "home", behind: "gone" })).toEqual([]);
  });

  it("goes between two that share an order key", () => {
    const elements = new Map(
      [...fileOf(["a", "page", "frame"], ["b", "page", "frame"], ["c", "page", "frame"])].map(
        ([id, element]) => [id, id === "page" ? element : { ...element, order: "a1" }],
      ),
    );
    const operations = moveLayer(treeOf(elements), "c", { holder: "page", behind: "b" });
    expect(idsIn(after(elements, operations), "page")).toEqual(["a", "c", "b"]);
  });

  const turned = fileOf(
    ["left", "page", "frame", box(100, 50, { width: 400, height: 300, rotation: 30 })],
    ["inner", "left", "frame", box(60, 40, { width: 200, height: 150, rotation: -75 })],
    ["shape", "inner", "rectangle", box(13, 27, { rotation: 12.5 })],
    ["right", "page", "frame", box(900, 0, { width: 300, height: 300, rotation: -20 })],
  );
  it.each(["page", "left", "right"])(
    "leaves a turned layer where it is seen: into %s",
    (holder) => {
      const now = after(turned, moveLayer(treeOf(turned), "shape", { holder, behind: null }));
      expect(now.nodes.get("shape")!.element.parentId).toBe(holder);
      expectStill(treeOf(turned), now);
    },
  );

  const grouped = fileOf(
    ["outer", "page", "group", { x: 300, y: 200, rotation: 40 }],
    ["group", "outer", "group", { x: 20, y: 10, rotation: 25 }],
    ["a", "group", "rectangle", box(0, 0)],
    ["b", "group", "rectangle", box(150, 90)],
    ["c", "page", "rectangle", box(700, 400)],
  );
  it.each([
    ["b", "page"],
    ["b", "outer"],
    ["c", "group"],
    ["c", "outer"],
  ])("leaves the rest of a turned group where it is: %s into %s", (id, holder) => {
    const now = after(grouped, moveLayer(treeOf(grouped), id, { holder, behind: null }));
    expect(now.nodes.get(id)!.element.parentId).toBe(holder);
    expectStill(treeOf(grouped), now);
  });
});

describe("layerStepTo", () => {
  const steps = (id: string, step: LayerStep) => layerStepTo(TREE, id, step);
  it("goes past the next one, in and out", () => {
    expect(steps("title", "forward")).toEqual({ holder: "home", behind: null });
    expect(steps("card", "backward")).toEqual({ holder: "home", behind: "title" });
    expect(steps("title", "in")).toEqual({ holder: "card", behind: null });
    expect(steps("photo", "out")).toEqual({ holder: "home", behind: null });
    expect(steps("title", "out")).toEqual({ holder: "page", behind: "map" });
  });
  it("stays at the ends", () => {
    expect(steps("card", "forward")).toBeNull();
    expect(steps("title", "backward")).toBeNull();
    expect(steps("photo", "in")).toBeNull();
    expect(steps("home", "out")).toBeNull();
  });
});
