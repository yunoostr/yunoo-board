import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { colorName, designLibrary, linkTo, styleOfText, textStylePatch } from "./designLibrary";

const saved = (id: string, type: string, props: DesignProps): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: DesignElementId.make("library"),
  order: "a0",
  type,
  version: 1,
  props,
});
const clay = saved("clay", "color", { name: "Clay", light: "#c2572f", dark: "#ffb08a" });
const title = saved("title", "text-style", { name: "Title", fontSize: 58, fontWeight: 700 });
const library = designLibrary(new Map([clay, title].map((each) => [each.id, each])), "dark");

it("lists colors and text styles apart, and adds a new one after them", () => {
  expect(library.colors).toEqual([clay]);
  expect(library.styles).toEqual([title]);
  const { id, operations } = library.make("color", { light: "#000000" });
  expect(operations).toMatchObject([{ type: "create", id, parentId: "library" }]);
  expect((operations[0] as { order: string }).order > "a0").toBe(true);
});

it("leaves a color as see-through as it was when it follows a saved one", () => {
  expect(linkTo("#11223380", clay, "dark")).toEqual({ color: "#ffb08a80", colorId: "clay" });
});

it("gives a whole text the settings of a style, and takes away those of its parts", () => {
  const props = {
    letterSpacing: 2,
    runs: { a: { order: "a0", text: "Low", fontSize: 12, color: "#112233" } },
  };
  const patch = textStylePatch(props, title);
  expect(patch).toMatchObject({ textStyle: "title", fontSize: 58, letterSpacing: null });
  expect(patch.runs).toEqual({ a: { fontSize: null } });
  expect(styleOfText(props)).toEqual({ fontSize: 12, letterSpacing: 2 });
});

it("names a color that follows a saved one, and gives the value of any other", () => {
  expect(colorName(library, { color: "#ffb08a", colorId: "clay" })).toBe("Clay");
  expect(colorName(library, { color: "#ffb08a", colorId: "gone" })).toBe("#ffb08a");
  expect(colorName(null, { color: "#ffb08a" })).toBe("#ffb08a");
});
