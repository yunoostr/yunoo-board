import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import type { DesignOperation, DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { at, type Drawn, fileOf, treeOf } from "../../../../test/designFile";
import { align, holdTogether, moveAll, resizeAll, ungroup } from "../designArrange";
import { createIn, placeAt, sizeTo } from "../designChanges";
import { copyDesign, pasteDesign } from "../designClipboard";
import type { DesignTree } from "../designTree";
import { freeFrame, layOutFrame, sizeAs, sizingsFor } from "./autoLayout";
import { laidOutIn, layoutGaps, linesOf } from "./layoutLines";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const after = (file: DesignElements, operations: ReadonlyArray<DesignOperation>) =>
  withDesignOperations(file, operations);
const ids = () => {
  let count = 0;
  return () => `new${++count}`;
};
const order = (tree: DesignTree, id: string) =>
  tree.nodes.get(id)!.children.map(({ element }) => String(element.id));
const boxes = (tree: DesignTree, ...wanted: ReadonlyArray<string>) =>
  wanted.map((id) => {
    const { x, y, width, height } = tree.nodes.get(id)!.box;
    return [x, y, width, height];
  });
/** Where everything is on the page, to compare before and after. */
const everything = (tree: DesignTree) =>
  Object.fromEntries([...tree.nodes.keys()].map((id) => [id, at(tree, id)]));
const expectStill = (before: DesignTree, now: DesignTree) => {
  for (const [id, place] of Object.entries(everything(before))) {
    const moved = at(now, id);
    expect(Math.abs(moved.middle.x - place.middle.x), id).toBeLessThan(0.01);
    expect(Math.abs(moved.middle.y - place.middle.y), id).toBeLessThan(0.01);
    expect(Math.abs(moved.width - place.width), id).toBeLessThan(0.01);
    expect(Math.abs(moved.height - place.height), id).toBeLessThan(0.01);
  }
};

/** Three rows put down by hand, not in the order they were drawn. */
const BY_HAND = fileOf(
  ["f", "page", "frame", box(500, 100, 390, 460)],
  ["second", "f", "rectangle", box(18, 142, 352, 90)],
  ["first", "f", "rectangle", { ...box(20, 24, 350, 90), rotation: -2 }],
  ["third", "f", "rectangle", box(21, 257, 349, 90)],
  ["gone", "f", "rectangle", { ...box(5, 5, 10, 10), hidden: true }],
);
const layout = (settings: DesignProps): DesignProps => ({ layout: settings });

describe("from free to automatic", () => {
  it("makes a tidy list of three rows, in one change", () => {
    const now = treeOf(after(BY_HAND, layOutFrame(treeOf(BY_HAND), "f", ids())));
    expect(order(now, "f")).toEqual(["first", "second", "third", "gone"]);
    expect(now.nodes.get("f")!.box).toEqual(treeOf(BY_HAND).nodes.get("f")!.box);
    // Straight, as wide as each other and as far from each other, where the first one was.
    expect(boxes(now, "first", "second", "third")).toEqual([
      [18, 24, 352, 90],
      [18, 141, 352, 90],
      [18, 258, 352, 90],
    ]);
    expect(now.nodes.get("first")!.box.rotation).toBe(0);
  });

  it("holds together what is on each other", () => {
    const file = fileOf(
      ["f", "page", "frame", box(0, 0, 300, 400)],
      ["card2", "f", "rectangle", box(10, 120, 280, 80)],
      ["card1", "f", "rectangle", box(10, 20, 280, 80)],
      ["title1", "f", "text", box(20, 30, 100, 20)],
      ["title2", "f", "text", box(20, 130, 100, 20)],
    );
    const tree = treeOf(file);
    const now = treeOf(after(file, layOutFrame(tree, "f", ids())));
    expect(order(now, "f").map((id) => order(now, id))).toEqual([
      ["card1", "title1"],
      ["card2", "title2"],
    ]);
    expectStill(tree, now);
  });

  it("leaves a locked element as it is, and forgets what an element filled before", () => {
    const file = fileOf(
      ["f", "page", "frame", box(0, 0, 300, 100)],
      ["a", "f", "rectangle", { ...box(10, 10, 50, 50), sizing: { horizontal: "fill" } }],
      ["b", "f", "rectangle", { ...box(80, 10, 50, 50), locked: true }],
    );
    const operations = layOutFrame(treeOf(file), "f", ids());
    expect(operations.map(({ id }) => id)).toEqual(["a", "f"]);
    expect(boxes(treeOf(after(file, operations)), "a", "b")).toEqual([
      [10, 10, 50, 50],
      [80, 10, 50, 50],
    ]);
  });

  it("gives a path without a size the room of its curves", () => {
    const file = fileOf(
      ["f", "page", "frame", { ...box(0, 0, 300, 100), layout: { mode: "row", gap: 10 } }],
      ["path", "f", "path", { data: "M0,0L40,0L20,30Z" }],
      ["next", "f", "rectangle", box(0, 0, 50, 50)],
    );
    expect(boxes(treeOf(file), "path", "next")).toEqual([
      [0, 0, 40, 30],
      [50, 0, 50, 50],
    ]);
  });

  it("lays out an empty frame, for what comes", () => {
    const file = fileOf(["f", "page", "frame", box(0, 0, 300, 100)]);
    const now = after(file, layOutFrame(treeOf(file), "f", ids()));
    const drawn = createIn(treeOf(now), "f", "a", "rectangle", box(200, 80, 50, 50));
    expect(boxes(treeOf(after(now, drawn)), "a")).toEqual([[16, 16, 50, 50]]);
  });
});

/** Frames in frames, a turned element, a group and a text, all laid out. */
const NESTED = fileOf(
  [
    "f",
    "page",
    "frame",
    {
      ...box(50, 60, 400, 10),
      rotation: 20,
      sizing: { vertical: "hug" },
      ...layout({
        mode: "column",
        gap: 12,
        padding: { top: 9, left: 7, right: 5 },
        align: "center",
      }),
    },
  ],
  ["turned", "f", "star", { ...box(1, 2, 60, 40), rotation: 30 }],
  [
    "row",
    "f",
    "frame",
    {
      height: 80,
      sizing: { horizontal: "fill" },
      ...layout({ mode: "row", gap: 5, align: "end", padding: { left: 3 } }),
    },
  ],
  ["wide", "row", "rectangle", { height: 33, sizing: { horizontal: "fill" } }],
  [
    "deep",
    "row",
    "frame",
    {
      sizing: { horizontal: "fill", vertical: "fill" },
      ...layout({ mode: "row", justify: "end" }),
    },
  ],
  ["dot", "deep", "ellipse", box(0, 0, 11, 11)],
  ["group", "f", "group", { x: 300, y: 300 }],
  ["in", "group", "rectangle", box(40, 50, 60, 30)],
  ["too", "group", "rectangle", box(110, 90, 20, 30)],
  ["words", "f", "text", { ...box(0, 0, 90, 40), grow: "height" }],
  ["rule", "f", "line", { ...box(0, 0, 100, 0), sizing: { horizontal: "fill" } }],
);

/** Frames as large as what they hold, but stretched by the one they are in. */
const stretched = (mode: "row" | "column") => {
  const hug = { sizing: { horizontal: "hug", vertical: "hug" } };
  return fileOf(
    ["f", "page", "frame", { ...box(0, 0, 300, 200), ...layout({ mode, align: "stretch" }) }],
    ["in", "f", "frame", { ...hug, ...layout({ mode, align: "end", justify: "end" }) }],
    ["x", "in", "rectangle", box(0, 0, 40, 30)],
    ["words", "f", "text", { ...box(0, 0, 90, 40), grow: "none", ...hug }],
  );
};

describe("from automatic to free", () => {
  it.each(["row", "column"] as const)("keeps what a %s stretches as large as it is", (mode) => {
    const file = stretched(mode);
    const tree = treeOf(file);
    expect(boxes(tree, "in", "x")).toEqual(
      mode === "row"
        ? [
            [0, 0, 40, 200],
            [0, 170, 40, 30],
          ]
        : [
            [0, 0, 300, 30],
            [260, 0, 40, 30],
          ],
    );
    expectStill(tree, treeOf(after(file, freeFrame(tree, "f"))));
    // Taken out by hand, too: it is as far from its corner as before.
    const { box: before } = tree.nodes.get("in")!;
    const out = placeAt(tree, "in", { ...at(tree, "in"), middle: { x: 900, y: 900 } }, "page");
    const now = treeOf(after(file, out));
    expect(now.nodes.get("in")!.box).toMatchObject({ width: before.width, height: before.height });
    expect(now.nodes.get("x")!.box).toEqual(tree.nodes.get("x")!.box);
    // And copied to another page.
    const other = fileOf();
    const pasted = pasteDesign(treeOf(other), copyDesign(tree, file, ["in"])!, { x: 0, y: 0 });
    const copy = treeOf(after(other, pasted.operations)).nodes.get(pasted.ids[0]!)!;
    expect(copy.box).toMatchObject({ width: before.width, height: before.height });
    expect(copy.children[0]!.box).toEqual(tree.nodes.get("x")!.box);
  });

  it.each(["f", "row", "deep"])("moves nothing when %s is freed", (id) => {
    const tree = treeOf(NESTED);
    const operations = freeFrame(tree, id);
    expect(new Set(operations.map((operation) => operation.id)).size).toBe(operations.length);
    const now = treeOf(after(NESTED, operations));
    expect(now.nodes.get(id)!.element.props.layout).toBeUndefined();
    expectStill(tree, now);
  });

  it("puts a turned frame whole, and lets it follow what it holds once it is free", () => {
    const file = fileOf(
      [
        "f",
        "page",
        "frame",
        { ...box(0, 0, 300, 200), ...layout({ mode: "column", gap: 10, align: "stretch" }) },
      ],
      [
        "in",
        "f",
        "frame",
        {
          rotation: 90,
          sizing: { horizontal: "hug", vertical: "hug" },
          ...layout({ mode: "row" }),
        },
      ],
      ["x", "in", "rectangle", box(0, 0, 40, 30)],
      ["next", "f", "rectangle", box(0, 0, 40, 30)],
    );
    const tree = treeOf(file);
    // 30 wide and 40 high once turned, so what follows is under it.
    expect(at(tree, "in").middle.y).toBeCloseTo(20);
    expect(boxes(tree, "next")).toEqual([[0, 50, 40, 30]]);
    const now = treeOf(after(file, freeFrame(tree, "f")));
    expectStill(tree, now);
    expect(now.nodes.get("in")!.element.props.sizing).toEqual({
      horizontal: "hug",
      vertical: "hug",
    });
  });

  it.each(["middle", "bottom"])("leaves words at the %s of a tall row where they are", (place) => {
    const text = { ...box(0, 0, 90, 40), grow: "height", verticalAlign: place };
    const file = fileOf(
      [
        "f",
        "page",
        "frame",
        { ...box(0, 0, 300, 200), ...layout({ mode: "row", align: "stretch" }) },
      ],
      ["low", "f", "text", text],
      ["top", "f", "text", { ...text, verticalAlign: "top" }],
    );
    const tree = treeOf(file);
    const now = treeOf(after(file, freeFrame(tree, "f")));
    expect(now.nodes.get("low")!.box.height).toBe(200);
    expect(now.nodes.get("low")!.element.props.grow).toBe("none");
    expect(now.nodes.get("top")!.element.props.grow).toBe("height");
  });

  it("moves nothing when it goes back and forth", () => {
    const tree = treeOf(BY_HAND);
    const tidy = after(BY_HAND, layOutFrame(tree, "f", ids()));
    const free = after(tidy, freeFrame(treeOf(tidy), "f"));
    expectStill(treeOf(tidy), treeOf(free));
    expectStill(treeOf(tidy), treeOf(after(free, layOutFrame(treeOf(free), "f", ids()))));
  });
});

const LIST = fileOf(
  ["f", "page", "frame", { ...box(0, 0, 200, 300), ...layout({ mode: "column", gap: 10 }) }],
  ["a", "f", "rectangle", { ...box(900, 900, 50, 40), sizing: { horizontal: "fill" } }],
  ["b", "f", "rectangle", box(900, 900, 50, 40)],
  ["out", "page", "rectangle", box(400, 0, 50, 40)],
);

describe("what an element's size follows", () => {
  const sized = (id: string, side: "horizontal" | "vertical", to: "fixed" | "fill" | "hug") => {
    const tree = treeOf(LIST);
    return after(LIST, sizeAs(tree, tree.nodes.get(id)!, side, to));
  };
  it("fills its frame, or keeps the size it had", () => {
    expect(boxes(treeOf(sized("b", "horizontal", "fill")), "b")).toEqual([[0, 50, 200, 40]]);
    expect(sized("a", "horizontal", "fixed").get("a")!.props).toMatchObject({
      width: 200,
      sizing: {},
    });
  });

  it("does not let a frame and what it holds each take the other's size", () => {
    const hugging = sized("f", "horizontal", "hug");
    expect(boxes(treeOf(hugging), "f", "a")).toEqual([
      [0, 0, 200, 300],
      [0, 0, 200, 40],
    ]);
    const tree = treeOf(hugging);
    const filled = after(hugging, sizeAs(tree, tree.nodes.get("b")!, "horizontal", "fill"));
    expect(boxes(treeOf(filled), "f", "b")).toEqual([
      [0, 0, 200, 300],
      [0, 50, 200, 40],
    ]);
  });

  it("offers only what it can follow", () => {
    const tree = treeOf(NESTED);
    const offered = (id: string) => sizingsFor(tree, tree.nodes.get(id)!, "horizontal");
    expect(offered("f")).toEqual(["fixed", "hug"]);
    expect(offered("row")).toEqual(["fixed", "fill", "hug"]);
    expect(offered("words")).toEqual(["fixed", "fill", "hug"]);
    expect(offered("wide")).toEqual(["fixed", "fill"]);
    expect(offered("turned")).toEqual(["fixed"]);
    expect(offered("in")).toEqual(["fixed"]);
  });

  it("is a number again once it is dragged or typed", () => {
    const tree = treeOf(LIST);
    const typed = after(LIST, sizeTo(tree, tree.nodes.get("a")!, "width", 120));
    expect(boxes(treeOf(typed), "a", "b")).toEqual([
      [0, 0, 120, 40],
      [0, 50, 50, 40],
    ]);
    const { operations } = resizeAll(
      tree,
      ["a"],
      { x: 0, y: 1 },
      {
        by: { x: 0, y: 20 },
        keepsShape: false,
        snap: { reach: 0, seen: box(0, 0, 999, 999) },
      },
    );
    expect(boxes(treeOf(after(LIST, operations)), "a", "b")).toEqual([
      [0, 0, 200, 60],
      [0, 70, 50, 40],
    ]);
  });
});

describe("a hand in a frame that lays out what it holds", () => {
  const drag = (id: string, by: { x: number; y: number }, point: { x: number; y: number }) =>
    moveAll(treeOf(LIST), [id], id, {
      by,
      point,
      straight: false,
      snap: { reach: 6, seen: box(-500, -500, 2000, 2000) },
    });

  it("writes no place that the frame would not follow", () => {
    expect(drag("b", { x: 30, y: 30 }, { x: 50, y: 100 }).operations).toEqual([]);
    expect(align(treeOf(LIST), ["b"], "right")).toEqual([]);
  });

  it("takes an element out with the size and the place it is seen at", () => {
    const now = treeOf(after(LIST, drag("a", { x: 300, y: 100 }, { x: 420, y: 120 }).operations));
    expect(boxes(now, "a", "b")).toEqual([
      [300, 100, 200, 40],
      [0, 0, 50, 40],
    ]);
  });

  it.each([
    [10, ["out", "a", "b"]],
    [45, ["a", "out", "b"]],
    [290, ["a", "b", "out"]],
  ])("puts what comes in where the pointer is, at %d", (y, expected) => {
    const { operations } = drag("out", { x: -300, y: 0 }, { x: 120, y });
    expect(order(treeOf(after(LIST, operations)), "f")).toEqual(expected);
  });

  it.each(["group", "frame"] as const)("holds elements together in a %s, and lets go", (type) => {
    const tree = treeOf(LIST);
    const held = after(LIST, holdTogether(tree, ["a", "b"], { id: "new", type, props: {} }, 1));
    expectStill(tree, treeOf(held));
    if (type === "group") {
      expectStill(tree, treeOf(after(held, ungroup(treeOf(held), ["new"], 1))));
    }
  });
});

const three = (settings: DesignProps, width: number, ...more: ReadonlyArray<Drawn>) =>
  fileOf(
    ["f", "page", "frame", { ...box(100, 0, width, 300), ...layout(settings) }],
    ["a", "f", "rectangle", box(0, 0, 50, 40)],
    ["gone", "f", "rectangle", { ...box(0, 0, 50, 40), hidden: true }],
    ["b", "f", "rectangle", box(0, 0, 50, 40)],
    ["c", "f", "rectangle", box(0, 0, 50, 40)],
    ...more,
  );
const COLUMN = three({ mode: "column", gap: 10 }, 200);

describe("a drag in a frame that lays out what it holds", () => {
  const drag = (file: DesignElements, ids: ReadonlyArray<string>, by: { x: number; y: number }) => {
    const tree = treeOf(file);
    const lead = at(tree, ids[0]!).middle;
    const point = { x: lead.x + by.x, y: lead.y + by.y };
    const made = moveAll(tree, ids, ids[0]!, {
      by,
      point,
      straight: false,
      snap: { reach: 6, seen: box(-500, -500, 2000, 2000) },
    });
    const now = treeOf(after(file, made.operations));
    return {
      ...made,
      now,
      shown: order(now, "f").filter((id) => id !== "gone"),
    };
  };

  it.each([
    ["a", 10, ["a", "b", "c"]],
    ["a", 49, ["a", "b", "c"]],
    ["a", 51, ["b", "a", "c"]],
    ["a", 101, ["b", "c", "a"]],
    ["c", -49, ["a", "b", "c"]],
    ["c", -51, ["a", "c", "b"]],
    ["c", -115, ["c", "a", "b"]],
  ])("takes %s past another once it goes over its middle: %d", (id, y, expected) => {
    expect(drag(COLUMN, [id], { x: 0, y }).shown).toEqual(expected);
  });

  it("changes nothing when it comes back", () => {
    expect(drag(COLUMN, ["b"], { x: 12, y: 8 }).operations).toEqual([]);
  });

  it("shows what is held under the hand, and a line in the room that is made", () => {
    const { landing, now } = drag(COLUMN, ["a"], { x: 20, y: 60 });
    expect(landing?.held.map(({ node, place }) => [node.element.id, place.middle])).toEqual([
      ["a", { x: 145, y: 80 }],
    ]);
    expect(landing?.line).toEqual({ from: { x: 100, y: 70 }, to: { x: 300, y: 70 } });
    expect(boxes(now, "b", "a", "c")).toEqual([
      [0, 0, 50, 40],
      [0, 50, 50, 40],
      [0, 100, 50, 40],
    ]);
  });

  it.each([
    ["one", { x: 0, y: 65 }, "f", ["two", "one", "three"]],
    ["from", { x: -300, y: 45 }, "f", ["one", "from", "two", "three"]],
    ["chip", { x: -300, y: 0 }, "two", ["one", "two", "three"]],
  ])("takes %s among cards, and into one only when it is smaller", (id, by, holder, expected) => {
    const card = box(0, 0, 200, 50);
    const file = fileOf(
      ["f", "page", "frame", { ...box(0, 0, 200, 300), ...layout({ mode: "column", gap: 10 }) }],
      ["one", "f", "frame", card],
      ["two", "f", "frame", card],
      ["three", "f", "frame", card],
      ["other", "page", "frame", { ...box(300, 0, 200, 300), ...layout({ mode: "column" }) }],
      ["from", "other", "frame", card],
      ["chip", "page", "rectangle", box(380, 65, 40, 20)],
    );
    const { now, shown } = drag(file, [id], by);
    expect(now.nodes.get(id)?.element.parentId).toBe(holder);
    expect(shown).toEqual(expected);
  });

  // The picture is as wide as its card, and each card as its list.
  it.each([
    ["in its card", "photo", { x: 0, y: 45 }, "card", ["words", "photo"]],
    ["in its card, a little", "photo", { x: 6, y: 6 }, "card", ["photo", "words"]],
    ["into the next card", "photo", { x: 0, y: 95 }, "next", ["other", "photo"]],
    ["into the next list", "card", { x: 220, y: -5 }, "second", ["card", "last"]],
  ])("keeps what is as wide as what holds it %s", (_, id, by, holder, expected) => {
    for (const mode of ["column", "free"]) {
      const list = { width: 200, height: 300, ...layout({ mode: "column", gap: 10 }) };
      const card = { width: 200, height: 80, ...layout({ mode }) };
      const file = fileOf(
        ["f", "page", "frame", { ...box(0, 0, 420, 300), ...layout({ mode: "row", gap: 20 }) }],
        ["first", "f", "frame", list],
        ["card", "first", "frame", card],
        ["photo", "card", "rectangle", box(0, 0, 200, 40)],
        ["words", "card", "rectangle", box(0, 40, 90, 30)],
        ["next", "first", "frame", card],
        ["other", "next", "rectangle", box(0, 0, 90, 20)],
        ["second", "f", "frame", list],
        ["last", "second", "frame", card],
      );
      const { now } = drag(file, [id], by);
      expect(now.nodes.get(id)?.element.parentId).toBe(holder);
      if (mode === "column") expect(order(now, holder)).toEqual(expected);
    }
  });

  it("takes several along, one after the other", () => {
    const { shown, landing } = drag(COLUMN, ["a", "b"], { x: 0, y: 120 });
    expect(shown).toEqual(["c", "a", "b"]);
    expect(landing?.held).toHaveLength(2);
  });

  it("goes from line to line in a row that wraps", () => {
    // Two on the first line, one under them.
    const wrapped = three({ mode: "row", wrap: true, gap: 10 }, 115);
    expect(boxes(treeOf(wrapped), "a", "b", "c")).toEqual([
      [0, 0, 50, 40],
      [60, 0, 50, 40],
      [0, 50, 50, 40],
    ]);
    expect(drag(wrapped, ["c"], { x: 0, y: 5 }).operations).toEqual([]);
    expect(drag(wrapped, ["c"], { x: -5, y: -50 }).shown).toEqual(["c", "a", "b"]);
    expect(drag(wrapped, ["c"], { x: 40, y: -50 }).shown).toEqual(["a", "c", "b"]);
    expect(drag(wrapped, ["a"], { x: 5, y: 50 }).shown).toEqual(["b", "c", "a"]);
    const { line } = drag(wrapped, ["c"], { x: 40, y: -50 }).landing!;
    expect(line).toEqual({ from: { x: 185, y: 0 }, to: { x: 185, y: 40 } });
  });

  it("follows a turned frame", () => {
    const turned = fileOf(
      [
        "f",
        "page",
        "frame",
        { ...box(0, 0, 200, 200), rotation: 90, ...layout({ mode: "column" }) },
      ],
      ["a", "f", "rectangle", box(0, 0, 50, 40)],
      ["b", "f", "rectangle", box(0, 0, 50, 40)],
    );
    // Down in the frame is to the left on the page.
    expect(drag(turned, ["a"], { x: -50, y: 0 }).shown).toEqual(["b", "a"]);
    expect(drag(turned, ["a"], { x: 0, y: 50 }).operations).toEqual([]);
  });
});

describe("the room a frame leaves between what it holds", () => {
  const gaps = (settings: DesignProps, width = 200) =>
    layoutGaps(treeOf(three(settings, width)).nodes.get("f")!).map(
      ({ along, rect }) => [along, rect.x, rect.y, rect.width, rect.height] as const,
    );

  it("goes from margin to margin, and skips what is hidden", () => {
    const padding = { left: 20, right: 30, top: 5 };
    expect(gaps({ mode: "column", gap: 10, padding })).toEqual([
      ["y", 20, 45, 150, 10],
      ["y", 20, 95, 150, 10],
    ]);
    expect(gaps({ mode: "row", gap: 10, padding })).toEqual([
      ["x", 70, 5, 10, 295],
      ["x", 130, 5, 10, 295],
    ]);
  });

  it("is what is seen when it is spread, on each line and between lines", () => {
    expect(gaps({ mode: "row", justify: "space-between" })).toEqual([
      ["x", 50, 0, 25, 300],
      ["x", 125, 0, 25, 300],
    ]);
    expect(gaps({ mode: "row", wrap: true, gap: 10, crossGap: 7 }, 115)).toEqual([
      ["x", 50, 0, 10, 40],
      ["y", 0, 40, 115, 7],
    ]);
    expect(gaps({ mode: "column" })).toEqual([]);
  });

  it("takes what rounding leaves for no other line", () => {
    const file = fileOf(
      ["f", "page", "frame", { ...box(0, 0, 100, 90), ...layout({ mode: "row", wrap: true }) }],
      ...["a", "b", "c", "d"].map((id): Drawn => [
        id,
        "f",
        "rectangle",
        { width: 33.3337, height: 20 },
      ]),
    );
    const lines = linesOf(laidOutIn(treeOf(file).nodes.get("f")!));
    expect(lines.map((line) => line.map(({ id }) => id))).toEqual([["a", "b", "c"], ["d"]]);
  });
});
