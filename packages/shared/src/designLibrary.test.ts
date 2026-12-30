import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  DESIGN_KEPT,
  DESIGN_LIBRARY,
  drawnDesign,
  resolveDesign,
  unlinkedDesignProps,
} from "./designLibrary.ts";

const element = (
  id: string,
  type: string,
  parentId: string | null,
  props: DesignProps = {},
): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: "a0",
  type,
  version: 1,
  props,
});
const file = (...elements: ReadonlyArray<DesignElement>) =>
  new Map<string, DesignElement>(elements.map((each) => [each.id, each]));
const following = (colorId: string, color = "#111111") => ({
  fills: { base: { order: "a0", kind: "solid", color, colorId } },
});
const colorOf = (elements: ReadonlyMap<string, DesignElement>, id: string) =>
  (elements.get(id)!.props.fills as { base: { color: string } }).base.color;

const clay = element("clay", "color", DESIGN_LIBRARY, {
  name: "Clay",
  light: "#c2410c",
  dark: "#fdba74",
});
const page = element("page", "page", null);

describe("resolveDesign", () => {
  it("gives each color the value of the closest frame's mode, and keeps how see-through it is", () => {
    const all = resolveDesign(
      file(
        page,
        clay,
        element("day", "frame", "page", following("clay")),
        element("night", "frame", "page", { colorMode: "dark", ...following("clay", "#00000080") }),
        element("group", "group", "night"),
        element("inside", "ellipse", "group", following("clay")),
        element("lamp", "frame", "night", { colorMode: "light" }),
        element("lit", "ellipse", "lamp", following("clay")),
      ),
    );
    expect(["day", "night", "inside", "lit"].map((id) => colorOf(all, id))).toEqual([
      "#c2410c",
      "#fdba7480",
      "#fdba74",
      "#c2410c",
    ]);
    // Still said, for the panel to name it.
    expect(all.get("day")!.props.fills).toMatchObject({ base: { colorId: "clay" } });
  });

  it("follows a saved color in gradients, strokes, shadows and parts of a text", () => {
    const linked = { color: "#000000", colorId: "clay" };
    const shape = element("shape", "text", "page", {
      fills: { g: { order: "a0", kind: "linear", stops: { a: { at: 0, ...linked } } } },
      strokes: { s: { order: "a0", width: 1, ...linked } },
      effects: { e: { order: "a0", kind: "shadow", ...linked } },
      runs: { r: { order: "a0", text: "Kiln", ...linked } },
    });
    const { props } = resolveDesign(file(page, clay, shape)).get("shape")!;
    expect(JSON.stringify(props).match(/#c2410c/g)).toHaveLength(4);
  });

  it("writes a text as its style says, and drops what the style leaves unsaid", () => {
    const style = element("title", "text-style", DESIGN_LIBRARY, { name: "Title", fontSize: 58 });
    const text = element("text", "text", "page", {
      textStyle: "title",
      fontSize: 12,
      italic: true,
      align: "center",
    });
    expect(resolveDesign(file(page, style, text)).get("text")!.props).toEqual({
      textStyle: "title",
      fontSize: 58,
      align: "center",
    });
  });

  it("keeps the look of what followed a deleted color, and the color of one that is not there", () => {
    const all = resolveDesign(
      file(
        page,
        { ...clay, parentId: DESIGN_KEPT },
        element("kept", "frame", "page", { colorMode: "dark", ...following("clay") }),
        element("lost", "frame", "page", following("nowhere")),
      ),
    );
    expect(colorOf(all, "kept")).toBe("#fdba74");
    expect(colorOf(all, "lost")).toBe("#111111");
  });

  it("gives back the same objects until something they show changes", () => {
    const plain = file(page, element("box", "frame", "page"));
    expect(resolveDesign(plain)).toBe(plain);

    const linked = element("linked", "frame", "page", following("clay"));
    const before = resolveDesign(file(page, clay, linked)).get("linked");
    expect(
      resolveDesign(file(page, clay, linked, element("more", "frame", "page"))).get("linked"),
    ).toBe(before);
    const darker = { ...clay, props: { ...clay.props, light: "#7c2d12" } };
    expect(colorOf(resolveDesign(file(page, darker, linked)), "linked")).toBe("#7c2d12");
  });
});

it("draws a file for an app that knows no library", () => {
  const drawn = drawnDesign(
    file(page, clay, element("box", "frame", "page", following("clay"))),
    7,
  );
  expect(drawn.map(({ id }) => String(id))).toEqual(["page", "box"]);
  // Else the app would keep the box as it had it before the color changed.
  expect(drawn.map(({ version }) => version)).toEqual([7, 7]);
  expect(colorOf(file(...drawn), "box")).toBe("#c2410c");
});

it("takes away only the links to what is not there", () => {
  const props = {
    textStyle: "title",
    runs: { r: { order: "a0", text: "a", color: "#111111", colorId: "clay" } },
    ...following("sand"),
  };
  expect(unlinkedDesignProps(props, (id) => id === "clay")).toEqual({
    runs: props.runs,
    fills: { base: { order: "a0", kind: "solid", color: "#111111" } },
  });
});
