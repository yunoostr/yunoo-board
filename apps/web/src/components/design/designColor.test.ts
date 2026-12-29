import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { patchDesignProps } from "@yunoo/shared/designElement";
import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { colorOf, readColor } from "./designColor";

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
/** The settings once the element was given `color`, as the server would keep them. */
const given = (type: string, props: DesignProps, color: string) =>
  Result.getOrThrow(
    patchDesignProps(type, props, colorOf(element(type, props))!.settingsFor(color)),
  );

describe("colorOf", () => {
  it("shows and changes the fill in front, and keeps the others", () => {
    const fills = {
      back: solid("a0", "#111111"),
      front: solid("a1", "#22222280", { opacity: 0.5 }),
      unseen: solid("a2", "#333333", { hidden: true }),
    };
    expect(colorOf(element("ellipse", { fills }))!.color).toBe("#22222280");
    expect(given("ellipse", { fills }, "#abcdef")).toEqual({
      fills: { ...fills, front: { ...fills.front, color: "#abcdef" } },
    });
  });

  it("gives a first color, in front of what is hidden", () => {
    expect(given("frame", {}, "#abcdef")).toEqual({ fills: { base: solid("a0", "#abcdef") } });
    const base = solid("a0", "#111111", { hidden: true });
    const shape = given("frame", { fills: { base } }, "#abcdef");
    expect(Object.keys(shape.fills as DesignProps)).toHaveLength(2);
    expect(colorOf(element("frame", shape))!.color).toBe("#abcdef");
    expect(given("line", {}, "#abcdef")).toEqual({
      strokes: { base: { order: "a0", color: "#abcdef", width: 2 } },
    });
  });

  it("gives one color to a text whose parts had their own", () => {
    const props = {
      fills: { base: solid("a0", "#111111") },
      runs: {
        a: { order: "a0", text: "Low " },
        b: { order: "a1", text: "tide", color: "#ff0000" },
      },
    };
    expect(colorOf(element("text", props))!.isMixed).toBe(true);
    const after = given("text", props, "#abcdef");
    expect(colorOf(element("text", after))).toMatchObject({ color: "#abcdef", isMixed: false });
  });

  it("leaves a gradient in front alone", () => {
    const fills = { base: { order: "a0", kind: "linear", stops: {} } };
    expect(colorOf(element("rectangle", { fills }))).toBeNull();
  });
});

it("reads a color as people write it", () => {
  expect(["#FA0", " ffaa00 ", "#ffaa0080", "red", "#ffaa", ""].map(readColor)).toEqual([
    "#ffaa00",
    "#ffaa00",
    "#ffaa0080",
    null,
    null,
    null,
  ]);
});
