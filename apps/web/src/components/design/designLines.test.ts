import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import { DESIGN_LIMITS, type DesignOperation, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { at, fileOf, treeOf } from "../../../test/designFile";
import { combine, flatten } from "./combine/combineShapes";
import { detach } from "./copies/designCopies";
import { addState } from "./copies/designStates";
import { deleteAll, holdTogether, moveAll, ungroup } from "./designArrange";
import { resize } from "./designChanges";
import { copyDesign, pasteDesign } from "./designClipboard";
import { lineEnds } from "./designGeometry";
import { drawAttached, pullEnd } from "./designLines";
import { mask } from "./mask/maskShapes";

const FREE = { reach: 0, seen: { x: -5000, y: -5000, width: 10000, height: 10000 } };
const box = (x: number, y: number, width = 100, height = 60) => ({ x, y, width, height });
const arrow = (more: DesignProps = {}) => ({ from: "a", to: "b", ...more });
const after = (file: DesignElements, operations: ReadonlyArray<DesignOperation>) =>
  withDesignOperations(file, operations);
const drag = (file: DesignElements, id: string, x: number, y: number, over = { x: -4000, y: 0 }) =>
  after(
    file,
    moveAll(treeOf(file), [id], id, { by: { x, y }, point: over, straight: false, snap: FREE })
      .operations,
  );
/** Where a line goes on the page, to the unit. */
const goes = (file: DesignElements, id = "arrow") => {
  const { start, end } = lineEnds(at(treeOf(file), id));
  return [start, end].map(({ x, y }) => [Math.round(x) + 0, Math.round(y) + 0]);
};

const TWO = fileOf(
  ["a", "page", "rectangle", box(0, 0)],
  ["b", "page", "rectangle", box(200, 0)],
  ["arrow", "page", "line", arrow()],
);

describe("a line that hangs on two boxes", () => {
  it("goes from one to the other, and follows both without a change of its own", () => {
    expect(goes(TWO)).toEqual([
      [100, 30],
      [200, 30],
    ]);
    const moved = drag(TWO, "b", 100, 0);
    expect(goes(moved)).toEqual([
      [100, 30],
      [300, 30],
    ]);
    expect(moved.get("arrow")).toBe(TWO.get("arrow"));
    const wider = after(TWO, resize(treeOf(TWO), "a", { x: 1, y: 0 }, { x: 40, y: 0 }, false));
    expect(goes(wider)[0]).toEqual([140, 30]);
  });

  it("is somewhere when its boxes are at one place, straight or curved", () => {
    for (const more of [{}, { curved: true }]) {
      const file = fileOf(
        ["a", "page", "rectangle", box(10, 10)],
        ["b", "page", "rectangle", box(10, 10)],
        ["arrow", "page", "line", arrow(more)],
      );
      expect(goes(file)).toEqual([
        [60, 40],
        [60, 40],
      ]);
      expect(at(treeOf(file), "arrow").width).toBe(0);
      expect(goes(drag(file, "b", 300, 0))).toEqual([
        [110, 40],
        [310, 40],
      ]);
    }
  });

  it("goes to what a frame lays out, and takes no room there", () => {
    const layout = { mode: "row", gap: 20, padding: { left: 10, top: 10 } };
    const file = fileOf(
      ["row", "page", "frame", { x: 100, y: 100, width: 400, height: 200, layout }],
      ["a", "row", "rectangle", box(0, 0)],
      ["arrow", "row", "line", arrow()],
      ["b", "row", "rectangle", box(0, 0)],
      ["out", "page", "ellipse", box(100, 400, 100, 100)],
      ["down", "page", "line", { from: "a", to: "out" }],
    );
    expect(at(treeOf(file), "b").middle).toEqual({ x: 280, y: 140 });
    expect(goes(file)).toEqual([
      [210, 140],
      [230, 140],
    ]);
    expect(goes(file, "down")).toEqual([
      [155, 170],
      [155, 400],
    ]);
  });

  it("goes to a copy of a component, and between the parts of each copy", () => {
    const file = fileOf(
      ["card", "page", "frame", { ...box(0, 0, 300, 100), role: "component" }],
      ["a", "card", "rectangle", box(10, 20)],
      ["b", "card", "rectangle", box(190, 20)],
      ["arrow", "card", "line", arrow()],
      ["copy", "page", "instance", { component: "card", x: 0, y: 500 }],
      ["to-copy", "page", "line", { from: "card", to: "copy" }],
    );
    expect(goes(file, "copy/arrow")).toEqual([
      [110, 550],
      [190, 550],
    ]);
    expect(goes(file, "to-copy")).toEqual([
      [150, 100],
      [150, 500],
    ]);
    // The copy follows its component, and so does the line in it.
    expect(goes(drag(file, "b", 0, -10, { x: 240, y: 40 }), "copy/arrow")).toEqual([
      [110, 545],
      [190, 545],
    ]);
  });

  it("stays where it was when a box goes, and hangs on it again once it is back", () => {
    const moved = drag(TWO, "b", 50, 0);
    const gone = after(moved, deleteAll(treeOf(moved), ["b"], 1));
    expect(gone.has("b")).toBe(false);
    expect(goes(gone)).toEqual(goes(moved));
    expect(gone.get("arrow")!.props).toMatchObject(arrow());
    const back = new Map([...gone, ["b", moved.get("b")!]]);
    expect(goes(drag(back, "b", 50, 0))[1]).toEqual([300, 30]);
  });

  it("does not keep a box with more lines than one change takes from being deleted", () => {
    const lines = Array.from({ length: 600 }, (_, index) => `line-${index}`);
    const file = fileOf(
      ["a", "page", "rectangle", box(0, 0)],
      ["b", "page", "rectangle", box(200, 0)],
      ...lines.map((id) => [id, "page", "line", arrow()] as const),
    );
    const operations = deleteAll(treeOf(file), ["b"], 1);
    expect(operations.length).toBeLessThanOrEqual(DESIGN_LIMITS.operations);
    const gone = after(file, operations);
    expect(gone.has("b")).toBe(false);
    expect(goes(gone, "line-0")).toEqual(goes(file, "line-0"));
  });

  it("does not make the group it is in larger than what it goes to", () => {
    const group = { id: "group", type: "group", props: { name: "Group" } } as const;
    const grouped = after(TWO, holdTogether(treeOf(TWO), ["a", "b", "arrow"], group, 1));
    expect(at(treeOf(grouped), "group")).toMatchObject({ width: 300, height: 60 });
    expect(goes(grouped)).toEqual(goes(TWO));
    expect(goes(drag(grouped, "group", 10, 20))).toEqual([
      [110, 50],
      [210, 50],
    ]);
  });

  it("goes into what its two boxes are held in, and stays where it was when a group ends", () => {
    const group = { id: "group", type: "group", props: {} } as const;
    const grouped = after(TWO, holdTogether(treeOf(TWO), ["a", "b"], group, 1));
    expect(grouped.get("arrow")!.parentId).toBe("group");
    expect(goes(grouped)).toEqual(goes(TWO));

    const file = fileOf(
      ["group", "page", "group", { x: 0, y: 0 }],
      ["a", "group", "rectangle", box(0, 0)],
      ["b", "page", "rectangle", box(200, 0)],
      ["arrow", "page", "line", { from: "group", to: "b" }],
    );
    expect(goes(file)).toEqual(goes(TWO));
    const apart = after(file, ungroup(treeOf(file), ["group"], 1));
    expect(apart.has("group")).toBe(false);
    expect(goes(apart)).toEqual(goes(TWO));
  });

  it("goes on to the frame that a detached copy becomes", () => {
    const file = fileOf(
      ["card", "page", "frame", { ...box(0, 0), role: "component" }],
      ["copy", "page", "instance", { component: "card", x: 200, y: 0 }],
      ["arrow", "page", "line", { from: "card", to: "copy" }],
    );
    const { operations, id } = detach(file, file.get("copy")!, 1);
    const apart = after(file, operations);
    expect(apart.get("arrow")!.props.to).toBe(id);
    expect(goes(apart)).toEqual(goes(TWO));
  });

  it("goes along into a frame with its second box, or the frame would cut it", () => {
    const file = fileOf(
      ["frame", "page", "frame", box(0, 300, 600, 300)],
      ["a", "frame", "rectangle", box(10, 10)],
      ["b", "page", "rectangle", box(200, 0)],
      ["arrow", "page", "line", arrow()],
    );
    const inside = drag(file, "b", 0, 400, { x: 250, y: 430 });
    expect(inside.get("b")!.parentId).toBe("frame");
    expect(inside.get("arrow")!.parentId).toBe("frame");
    expect(goes(inside)).toEqual([
      [110, 364],
      [200, 406],
    ]);
  });
});

describe("a line and combined shapes", () => {
  const file = fileOf(
    ["a", "page", "rectangle", box(0, 0)],
    ["c", "page", "rectangle", box(50, 20)],
    ["b", "page", "rectangle", box(400, 0)],
    ["arrow", "page", "line", arrow()],
    ["short", "page", "line", { from: "a", to: "c" }],
  );
  const both = { id: "one", operation: "unite" } as const;
  const combined = after(file, combine(treeOf(file), ["a", "c"], both, 0));

  it("stays out of the combination, and hangs on the shape that it hung on", () => {
    for (const id of ["arrow", "short"]) {
      expect(combined.get(id)!.parentId).toBe("page");
      expect(goes(combined, id)).toEqual(goes(file, id));
    }
    expect(combined.get("a")!.parentId).toBe("one");
  });

  it("is drawn from all of it, not from a shape that nobody sees", () => {
    const drawing = { tool: "arrow", id: "new", regular: false } as const;
    const ends = { from: { x: 75, y: 40 }, to: { x: 450, y: 30 } };
    const drawn = after(combined, drawAttached(treeOf(combined), "page", { ...drawing, ...ends }));
    expect(drawn.get("new")!.props).toMatchObject({ from: "one", to: "b" });
    expect(goes(drawn, "new")[0]).toEqual([150, 30]);
  });

  it("goes on to the path that takes its place", () => {
    const tree = treeOf(combined);
    const flat = after(combined, flatten(tree, tree.nodes.get("one")!, "path", 1));
    expect(flat.has("a")).toBe(false);
    expect(flat.get("arrow")!.props).toMatchObject({ from: "path", to: "b" });
    expect(goes(flat)[0]).toEqual([150, 30]);
    // Between two shapes that are one now, it is where it was.
    expect(goes(flat, "short")).toEqual(goes(combined, "short"));
  });
});

it("leaves a line on what a mask takes, the shape that cuts included", () => {
  const file = fileOf(
    ["photo", "page", "image", box(0, 0, 300, 200)],
    ["round", "page", "ellipse", box(50, 50, 100, 100)],
    ["b", "page", "rectangle", box(500, 70)],
    ["fromPhoto", "page", "line", { from: "photo", to: "b" }],
    ["fromShape", "page", "line", { from: "round", to: "b" }],
  );
  const cut = after(file, mask(treeOf(file), ["photo", "round"], "cut", 1));
  expect(cut.get("round")!.parentId).toBe("cut");
  for (const id of ["fromPhoto", "fromShape"]) expect(goes(cut, id)).toEqual(goes(file, id));
});

it("hangs a line on all of a mask, at the edge of its shape", () => {
  const cut = fileOf(
    ["cut", "page", "mask", {}],
    ["photo", "cut", "image", box(0, 0, 300, 200)],
    ["round", "cut", "ellipse", { ...box(50, 50, 100, 100), cuts: true }],
    ["b", "page", "rectangle", box(500, 70)],
  );
  const drawing = { tool: "arrow", id: "new", regular: false } as const;
  const ends = { from: { x: 100, y: 100 }, to: { x: 550, y: 100 } };
  const drawn = after(cut, drawAttached(treeOf(cut), "page", { ...drawing, ...ends }));
  expect(drawn.get("new")!.props).toMatchObject({ from: "cut", to: "b" });
  expect(goes(drawn, "new")[0]).toEqual([150, 100]);
});

describe("drawing by hand", () => {
  const drawn = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const id = "new";
    const drawing = { tool: "arrow", id, from, to, regular: false } as const;
    return after(TWO, drawAttached(treeOf(TWO), "page", drawing)).get(id)!;
  };

  it("hangs a line on what it is drawn from and to, and leaves an end on nothing free", () => {
    expect(drawn({ x: 50, y: 30 }, { x: 250, y: 30 }).props).toMatchObject(arrow());
    const half = drawn({ x: 50, y: 30 }, { x: 150, y: 300 }).props;
    expect(half).toMatchObject({ from: "a" });
    expect(half).not.toHaveProperty("to");
    // Within one box, it is a line on it.
    const within = drawn({ x: 10, y: 30 }, { x: 80, y: 30 }).props;
    expect(within).not.toHaveProperty("from");
  });

  it("takes an end off, and hangs it on something else", () => {
    const tree = treeOf(TWO);
    const node = tree.nodes.get("arrow")!;
    const pull = (x: number, y: number, isFree = false) =>
      after(TWO, pullEnd(tree, node, "end", { point: { x, y }, straight: false, isFree }));
    const off = pull(300, 300);
    expect(off.get("arrow")!.props).not.toHaveProperty("to");
    expect(goes(off)[1]).toEqual([300, 300]);
    expect(pull(210, 30, true).get("arrow")!.props).not.toHaveProperty("to");
    expect(pull(210, 30).get("arrow")!.props.to).toBe("b");
  });
});

describe("copies of lines", () => {
  it("are of the newest format that anything in them needs", () => {
    const file = fileOf(
      ["one", "page", "combination", { operation: "unite" }],
      ["a", "one", "rectangle", box(0, 0)],
      ["arrow", "page", "line", { from: "one" }],
      ["plain", "page", "line", { width: 50 }],
    );
    const formatOf = (...ids: ReadonlyArray<string>) => copyDesign(treeOf(file), file, ids)!.format;
    expect(formatOf("plain")).toBe(1);
    expect(formatOf("one", "plain")).toBe(4);
    expect(formatOf("one", "arrow")).toBe(5);
  });

  it("hang on what is pasted with them, and stay where they were without it", () => {
    const tree = treeOf(TWO);
    const paste = (ids: ReadonlyArray<string>) => {
      const { operations } = pasteDesign(tree, copyDesign(tree, TWO, ids)!, { x: 0, y: 0 });
      const file = after(TWO, operations);
      const line = [...file.values()].find(({ id, type }) => type === "line" && !TWO.has(id))!;
      return { file, line };
    };
    const whole = paste(["a", "b", "arrow"]);
    const { from, to } = whole.line.props;
    expect([from, to].map((id) => whole.file.has(String(id)) && !TWO.has(String(id)))).toEqual([
      true,
      true,
    ]);
    const alone = paste(["arrow"]);
    expect(alone.line.props).toMatchObject({ width: 100 });
    expect(alone.line.props).not.toHaveProperty("from");
  });

  it("hang on the elements of a new state", () => {
    const file = fileOf(
      ["card", "page", "frame", { ...box(0, 0, 300, 100), role: "component", name: "Card" }],
      ["a", "card", "rectangle", box(10, 20)],
      ["b", "card", "rectangle", box(190, 20)],
      ["arrow", "card", "line", arrow()],
    );
    const names = { first: "Normal", next: String };
    const state = addState(file, treeOf(file), file.get("card")!, names, 0)!;
    const next = after(file, state.operations);
    const line = [...next.values()].find(({ id, type }) => type === "line" && id !== "arrow")!;
    expect(next.get(String(line.props.from))?.parentId).toBe(state.id);
    expect(next.get(String(line.props.to))?.parentId).toBe(state.id);
  });
});
