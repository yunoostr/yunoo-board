import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  autoLayoutOf,
  designLayoutCss,
  type DesignLooseItem,
  layOutDesign,
  layoutFrom,
  readingOrder,
  sizingOf,
} from "./designLayout.ts";

type Drawn = readonly [id: string, parent: string | null, type: string, props: DesignProps];
const lay = (...drawn: ReadonlyArray<Drawn>) => {
  const elements = drawn.map(([id, parent, type, props], index): DesignElement => ({
    id: DesignElementId.make(id),
    parentId: parent === null ? null : DesignElementId.make(parent),
    order: `a${index}`,
    type,
    version: 1,
    props,
  }));
  const number = (value: DesignProps[string] | undefined) => Number(value ?? 0);
  return layOutDesign(elements[0]!, {
    childrenOf: (id) => elements.filter(({ parentId }) => parentId === id),
    roomOf: ({ props }) => ({ width: number(props.width), height: number(props.height) }),
    // Ten units a letter, on lines of twenty.
    measure: ({ props }, width) => {
      const long = 10 * String(props.name).length;
      return width === null
        ? { width: long, height: 20 }
        : { width, height: 20 * Math.max(1, Math.ceil(long / Math.max(10, width))) };
    },
  });
};
const frame = (layout: DesignProps, more: DesignProps = {}): DesignProps => ({
  width: 300,
  height: 200,
  layout,
  ...more,
});
const box = (width: number, height: number, more: DesignProps = {}) => ({ width, height, ...more });
const FILL = { sizing: { horizontal: "fill" } };
const place = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe("laying out a frame", () => {
  it("puts elements after each other, within its padding", () => {
    const places = lay(
      ["f", null, "frame", frame({ mode: "column", gap: 10, padding: { top: 5, left: 7 } })],
      ["a", "f", "rectangle", box(100, 30, { x: 900, y: 900 })],
      ["gone", "f", "rectangle", box(100, 30, { hidden: true })],
      ["b", "f", "rectangle", box(50, 40)],
    );
    expect(places.get("a")).toEqual(place(7, 5, 100, 30));
    expect(places.get("b")).toEqual(place(7, 45, 50, 40));
    expect(places.has("gone")).toBe(false);
  });

  it.each([
    ["start", "start", 0, 0],
    ["center", "center", 65, 85],
    ["end", "end", 130, 170],
  ] as const)("aligns to the %s", (align, justify, x, y) => {
    const places = lay(
      ["f", null, "frame", frame({ mode: "row", gap: 10, align, justify })],
      ["a", "f", "rectangle", box(100, 30)],
      ["b", "f", "rectangle", box(60, 30)],
    );
    expect(places.get("a")).toEqual(place(x, y, 100, 30));
    expect(places.get("b")).toEqual(place(x + 110, y, 60, 30));
  });

  it("shares the room that is left between what fills it", () => {
    const places = lay(
      ["f", null, "frame", frame({ mode: "row", gap: 10, padding: { left: 20, right: 20 } })],
      ["a", "f", "rectangle", box(40, 30)],
      ["b", "f", "rectangle", box(1, 30, FILL)],
      ["c", "f", "rectangle", box(999, 1, { sizing: { horizontal: "fill", vertical: "fill" } })],
    );
    expect(places.get("b")).toEqual(place(70, 0, 100, 30));
    expect(places.get("c")).toEqual(place(180, 0, 100, 200));
  });

  it("goes on with another line when one is full", () => {
    const places = lay(
      ["f", null, "frame", frame({ mode: "row", wrap: true, gap: 20, crossGap: 5 })],
      ["a", "f", "rectangle", box(140, 30)],
      ["b", "f", "rectangle", box(140, 50)],
      ["c", "f", "rectangle", box(10, 30)],
    );
    expect(places.get("b")).toEqual(place(160, 0, 140, 50));
    expect(places.get("c")).toEqual(place(0, 55, 10, 30));
  });

  it("grows with a longer text and pushes what follows", () => {
    const list = (words: string) =>
      lay(
        ["f", null, "frame", frame({ mode: "column", gap: 10 }, { sizing: { vertical: "hug" } })],
        ["t", "f", "text", { name: words, grow: "height", width: 1, ...FILL }],
        ["b", "f", "rectangle", box(50, 40)],
      );
    expect(list("short").get("b")).toEqual(place(0, 30, 50, 40));
    expect(list("a text of more than thirty letters").get("b")).toEqual(place(0, 50, 50, 40));
    expect(list("a text of more than thirty letters").get("f")!.height).toBe(90);
  });

  it("lays out frames in frames, down to the sizes of the inner ones", () => {
    const places = lay(
      ["list", null, "frame", frame({ mode: "column", gap: 8, padding: { left: 10, right: 10 } })],
      ["row", "list", "frame", { layout: { mode: "row", gap: 6, padding: { top: 4 } }, ...FILL }],
      ["dot", "row", "ellipse", box(20, 20)],
      ["words", "row", "frame", { layout: { mode: "column" }, ...FILL }],
      ["title", "words", "text", { name: "Title", grow: "width" }],
      ["note", "words", "text", { name: "x".repeat(30), grow: "height", ...FILL }],
      ["after", "list", "rectangle", box(280, 10)],
    );
    expect(places.get("row")).toEqual(place(10, 0, 280, 64));
    expect(places.get("words")).toEqual(place(26, 4, 254, 60));
    expect(places.get("note")).toEqual(place(0, 20, 254, 40));
    expect(places.get("after")).toEqual(place(10, 72, 280, 10));
  });

  it("asks once for each frame, however deep it is", () => {
    const deep = Array.from({ length: 60 }, (_, index): Drawn => [
      `f${index}`,
      index === 0 ? null : `f${index - 1}`,
      "frame",
      { layout: { mode: "column", padding: { top: 1 } } },
    ]);
    expect(lay(...deep).get("f0")!.height).toBe(60);
  });
});

describe("the size of an element", () => {
  const row = autoLayoutOf({ type: "frame", props: { layout: { mode: "row" } } });
  it.each([
    ["rectangle", FILL, "fill", "fixed"],
    ["rectangle", { ...box(1, 1), sizing: { horizontal: "hug" } }, "fixed", "fixed"],
    ["group", FILL, "fixed", "fixed"],
    ["rectangle", { ...FILL, rotation: 4 }, "fixed", "fixed"],
    ["text", { grow: "width" }, "hug", "hug"],
    ["text", { ...box(10, 10), grow: "height" }, "fixed", "hug"],
    ["text", box(10, 10), "fixed", "fixed"],
    // One line of words is as wide as they are.
    ["text", { ...FILL, grow: "width" }, "hug", "hug"],
  ] as const)("a %s with %o is %s and %s", (type, props, horizontal, vertical) => {
    expect(sizingOf({ type, props }, row)).toEqual({ horizontal, vertical });
  });
  it("fills nothing outside of a frame that lays it out", () => {
    expect(sizingOf({ type: "rectangle", props: FILL }, null).horizontal).toBe("fixed");
  });
});

const item = (id: string, x: number, y: number, width: number, height: number) =>
  ({ id, rect: { x, y, width, height } }) satisfies DesignLooseItem;

describe("a layout from what was put by hand", () => {
  it("makes a list of rows that are not quite in line", () => {
    const made = layoutFrom({ width: 390, height: 600 }, [
      item("last", 20, 220, 350, 80),
      item("first", 22, 20, 348, 80),
      item("second", 19, 118, 351, 80),
    ]);
    expect(made.order).toEqual(["first", "second", "last"]);
    expect(made.layout).toEqual({
      mode: "column",
      gap: 20,
      padding: { top: 20, right: 20, bottom: 20, left: 19 },
    });
    expect([...made.filling].sort()).toEqual(["first", "last", "second"]);
  });

  it("makes a row, on the middle when that is where they are", () => {
    const { layout, order } = layoutFrom({ width: 400, height: 100 }, [
      item("b", 90, 20, 100, 60),
      item("a", 20, 40, 50, 20),
      item("c", 210, 30, 40, 40),
    ]);
    expect(order).toEqual(["a", "b", "c"]);
    expect(layout).toMatchObject({ mode: "row", gap: 20, align: "center" });
  });

  it("keeps the lines of a grid", () => {
    const { layout, order } = layoutFrom({ width: 400, height: 400 }, [
      item("d", 10, 80, 100, 50),
      item("a", 10, 10, 100, 50),
      item("b", 120, 12, 100, 50),
    ]);
    expect(order).toEqual(["a", "b", "d"]);
    // A third one would fit on the first line, were the frame as wide as it looks.
    expect(layout).toMatchObject({ mode: "row", wrap: true, gap: 10, padding: { right: 180 } });
  });

  it("reads in the direction that is asked for", () => {
    const items = [item("b", 200, 0, 10, 10), item("a", 0, 5, 10, 10), item("c", 0, 50, 10, 10)];
    expect(readingOrder(items, "row")).toEqual(["a", "b", "c"]);
    expect(readingOrder(items, "column")).toEqual(["b", "a", "c"]);
  });
});

it("says the same in CSS", () => {
  const layout = autoLayoutOf({
    type: "frame",
    props: { layout: { mode: "row", wrap: true, gap: 4, crossGap: 8, align: "end" } },
  })!;
  expect(designLayoutCss(layout)).toMatchObject({
    "flex-direction": "row",
    "flex-wrap": "wrap",
    gap: "8px 4px",
    "align-items": "flex-end",
  });
});
