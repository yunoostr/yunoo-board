import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { patchDesignProps } from "@yunoo/shared/designElement";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { colorAt, entriesOf, gradientOf, withAlpha } from "../designPaint";
import {
  addFill,
  canMove,
  colorsIn,
  fillsOf,
  gradientAngle,
  hasOwnColors,
  kindPatch,
  moveEntry,
  patchFill,
  roundedGradient,
  turnedGradient,
} from "./designEntries";

const element = (type: string, props: DesignProps): DesignElement => ({
  id: DesignElementId.make("one"),
  parentId: DesignElementId.make("page"),
  order: "a0",
  type,
  version: 1,
  props,
});
const solid = (order: string, color: string, more: DesignProps = {}) => ({
  order,
  kind: "solid",
  color,
  ...more,
});
/** The element once `patch` was made, as the server would keep it. */
const after = ({ type, props }: DesignElement, patch: DesignProps) =>
  element(type, Result.getOrThrow(patchDesignProps(type, props, patch)));
const ids = ({ props }: DesignElement) => entriesOf(props.fills).map(({ id }) => id);

const three = element("rectangle", {
  fills: {
    back: solid("a0", "#111111"),
    image: solid("a1", "#222222"),
    front: solid("a2", "#333333"),
  },
});

describe("the fills of an element", () => {
  it("go one place forward or backward, and no further than the ends", () => {
    const forward = moveEntry(three.props, "fills", "back", "forward")!;
    expect(ids(after(three, forward))).toEqual(["image", "back", "front"]);
    expect(Object.keys(forward.fills as DesignProps)).toEqual(["back"]);
    const backward = moveEntry(three.props, "fills", "front", "backward")!;
    expect(ids(after(three, backward))).toEqual(["back", "front", "image"]);
    expect(moveEntry(three.props, "fills", "front", "forward")).toBeNull();
    expect(moveEntry(three.props, "fills", "back", "backward")).toBeNull();
  });

  // A bot may number them as it likes: the server takes any key for the entries of a list.
  it.each([
    ["1 to 10", ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]],
    ["a1 to a10", ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10"]],
    ["a0, a00, a01", ["a0", "a00", "a01"]],
    ["anything", ["", "-", "é", "zz", "~"]],
  ])("find a place among keys of another kind: %s", (_, orders) => {
    const fills = Object.fromEntries(
      orders.map((order, index) => [`f${index}`, solid(order, "#111111")]),
    );
    const numbered = element("rectangle", { fills });
    const before = ids(numbered);
    const more = ids(after(numbered, addFill(numbered)));
    expect(more.slice(0, -1)).toEqual(before);
    expect(more).toHaveLength(orders.length + 1);
    for (const [at, id] of before.entries()) {
      for (const [way, to] of [
        ["forward", at + 1],
        ["backward", at - 1],
      ] as const) {
        const patch = moveEntry(numbered.props, "fills", id, way);
        const canGo = to >= 0 && to < before.length;
        expect(canMove(entriesOf(fills), id, way)).toBe(canGo);
        const wanted = before.toSpliced(at, 1).toSpliced(to, 0, id);
        if (canGo) expect(ids(after(numbered, patch!))).toEqual(wanted);
        else expect(patch).toBeNull();
      }
    }
  });

  it("get a new one in front, and keep the others as they are", () => {
    const more = after(three, addFill(three));
    expect(ids(more).slice(0, 3)).toEqual(["back", "image", "front"]);
    expect(ids(more)).toHaveLength(4);
  });

  it("change into a gradient and back with settings the server takes", () => {
    const linear = after(
      three,
      patchFill(three, "front", kindPatch(solid("a2", "#333333"), "linear")),
    );
    const fill = entriesOf(linear.props.fills).at(-1)!.settings;
    expect(gradientOf(fill)?.stops.map(({ color }) => color)).toEqual(["#333333", "#ffffff"]);
    const radial = after(linear, patchFill(linear, "front", kindPatch(fill, "radial")));
    expect(gradientOf(entriesOf(radial.props.fills).at(-1)!.settings)).toMatchObject({
      kind: "radial",
      from: { x: 0.5, y: 0.5 },
      stops: [{ color: "#333333" }, { color: "#ffffff" }],
    });
    expect(after(radial, patchFill(radial, "front", kindPatch(fill, "solid")))).toEqual(three);
  });
});

describe("the fill of a text", () => {
  it("is black until it is given one, and that black can be changed or covered", () => {
    const text = element("text", {});
    expect(fillsOf(text).map(({ settings }) => settings.color)).toEqual(["#000000"]);
    expect(after(text, patchFill(text, "base", { hidden: true })).props.fills).toEqual({
      base: solid("a0", "#000000", { hidden: true }),
    });
    expect(ids(after(text, addFill(text)))[0]).toBe("base");
    expect(ids(after(text, addFill(text)))).toHaveLength(2);
  });

  it("gives its color to the parts that had their own, and only its color", () => {
    const text = element("text", {
      fills: { base: solid("a0", "#111111") },
      runs: {
        a: { order: "a0", text: "Low " },
        b: { order: "a1", text: "tide", color: "#ff0000" },
      },
    });
    expect(hasOwnColors(text)).toBe(true);
    expect(hasOwnColors(after(text, patchFill(text, "base", { opacity: 0.5 })))).toBe(true);
    const blue = after(text, patchFill(text, "base", { color: "#0000ff" }));
    expect(hasOwnColors(blue)).toBe(false);
  });
});

describe("colors", () => {
  it("are mixed between two stops, see-through ones included", () => {
    const stops = [
      { id: "a", at: 0.2, color: "#000000" },
      { id: "b", at: 0.6, color: "#c8c8c801" },
    ];
    expect([0, 0.4, 1].map((at) => colorAt(stops, at))).toEqual([
      "#000000",
      // The nearly clear one hardly tints it, as in CSS.
      "#01010180",
      "#c8c8c801",
    ]);
    expect([0, 0.45, 1].map((alpha) => withAlpha("#AABBCC11", alpha))).toEqual([
      "#aabbcc00",
      "#aabbcc73",
      "#aabbcc",
    ]);
  });

  it("of the file come with the most used first, each one once", () => {
    const shadow = { order: "a0", kind: "shadow", x: 0, y: 0, blur: 1, color: "#33333340" };
    expect(colorsIn([three, element("star", { effects: { shadow } })])).toEqual([
      "#333333",
      "#111111",
      "#222222",
    ]);
  });
});

it("turns a gradient from one edge of the box to the other", () => {
  const size = { width: 200, height: 100 };
  const stops = { a: { at: 0, color: "#000000" } };
  for (const angle of [0, 45, 90, 200, 270]) {
    const gradient = gradientOf({ kind: "linear", stops, ...turnedGradient(angle, size) })!;
    expect(gradientAngle(gradient, size)).toBeCloseTo(angle, 1);
  }
  expect(turnedGradient(90, size)).toEqual({ from: { x: 0.5, y: 0 }, to: { x: 0.5, y: 1 } });
});

it("a radial gradient moves and grows, and still ends on the same side", () => {
  const size = { width: 200, height: 100 };
  const stops = { a: { order: "a0", at: 0, color: "#000000" } };
  const read = (points: DesignProps) => gradientOf({ kind: "radial", stops, ...points })!;
  const gradient = read({ from: { x: 0.5, y: 0.5 }, to: { x: 0.5, y: 1 } });
  expect(roundedGradient(gradient, size, { x: 40 })).toEqual({
    from: { x: 0.2, y: 0.5 },
    to: { x: 0.2, y: 1 },
  });
  expect(roundedGradient(gradient, size, { radius: 25 })).toEqual({
    from: { x: 0.5, y: 0.5 },
    to: { x: 0.5, y: 0.75 },
  });
});
