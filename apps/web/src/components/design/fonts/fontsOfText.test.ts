import { DesignElementId, type DesignProps } from "@yunoo/contracts";
import { DESIGN_FONTS, designFontNamed } from "@yunoo/shared/designFonts";
import { expect, it } from "vite-plus/test";

import { textStyle } from "../designText";
import { fontPatch, fontUses, importedFontsOf } from "./fontsOfText";

const run = (order: string, text: string, more = {}) => ({ order, text, ...more });

it("knows a font by its name, however it is written, and by the name of its files", () => {
  expect(designFontNamed(" jetbrains mono")?.name).toBe("JetBrains Mono");
  expect(designFontNamed("Inter Variable")?.name).toBe("Inter");
  expect(designFontNamed("Helvetica")).toBeUndefined();
});

it("never asks the device for a font that does not come with Yunoo", () => {
  const familyOf = (fontFamily: string) => textStyle({ fontFamily }).fontFamily;
  expect(familyOf("Helvetica")).toBe(textStyle({}).fontFamily);
  expect(familyOf("Inter")).toBe(textStyle({}).fontFamily);
  expect(familyOf("Fraunces")).toMatch(/^"Fraunces Variable", "Inter Variable"/);
});

it("says the font of every part, the default one included", () => {
  const fontNamesIn = (props: DesignProps) => fontUses(props).map(({ name }) => name);
  expect(fontNamesIn({})).toEqual(["Inter"]);
  const runs = { a: run("a0", "Low "), b: run("a1", "tide", { fontFamily: "Caveat" }) };
  expect(fontNamesIn({ runs })).toEqual(["Inter", "Caveat"]);
  expect(fontNamesIn({ runs, fontFamily: "Caveat" })).toEqual(["Caveat"]);
});

it("writes the whole text with a font, in the nearest weights it has", () => {
  const bagel = designFontNamed("Bagel Fat One")!;
  const props = {
    fontWeight: 700,
    runs: {
      a: run("a0", "Low "),
      b: run("a1", "tide", { fontFamily: "Caveat", fontWeight: 300 }),
    },
  };
  expect(fontPatch(props, bagel)).toEqual({
    fontFamily: "Bagel Fat One",
    // Someone else may be giving it one meanwhile.
    fontFile: null,
    fontWeight: 400,
    runs: { b: { fontFamily: null, fontFile: null, fontWeight: 400 } },
  });
  // Back to what a text is that names none, and what it has already is left alone.
  expect(fontPatch(props, DESIGN_FONTS[0]!)).toEqual({
    fontFamily: null,
    fontFile: null,
    runs: { b: { fontFamily: null, fontFile: null } },
  });
});

const fontFile = { asset: "ab".repeat(32), lightest: 300, heaviest: 700 };
it("writes with an imported font, and with one of Yunoo again, without leaving its file", () => {
  const props = { fontFamily: "Tide", fontFile, fontWeight: 300 };
  const [tide] = fontUses(props);
  expect(tide).toMatchObject({ name: "Tide", font: { ...fontFile, name: "Tide" } });
  // Its own name in the page, so no font of the device passes for it.
  expect(textStyle(props).fontFamily).toMatch(/^"design-font-(ab){32}", "Inter Variable"/);
  const bold = { runs: { a: run("a0", "Low", { fontFamily: "Caveat", fontWeight: 900 }) } };
  expect(fontPatch(bold, tide!.font!)).toEqual({
    fontFamily: "Tide",
    fontFile,
    runs: { a: { fontFamily: null, fontFile: null, fontWeight: 700 } },
  });
  const part = { ...props, runs: { a: run("a0", "Low", { fontFamily: "Tide", fontFile }) } };
  expect(fontPatch(part, designFontNamed("Bagel Fat One")!)).toEqual({
    fontFamily: "Bagel Fat One",
    fontFile: null,
    fontWeight: 400,
    runs: { a: { fontFamily: null, fontFile: null } },
  });
});

it("lists each imported font once, by name, and takes nothing else for one", () => {
  const text = (id: string, props: DesignProps, type = "text") => ({
    id: DesignElementId.make(id),
    parentId: null,
    order: "a0",
    version: 1,
    type,
    props,
  });
  const other = { ...fontFile, asset: "cd".repeat(32) };
  const names = importedFontsOf([
    text("a", { fontFamily: "Tide", fontFile }),
    text("b", { runs: { a: run("a0", "x", { fontFamily: "Shore", fontFile: other }) } }),
    text("c", { fontFamily: "Tide", fontFile }),
    text("d", { fontFamily: "Tide", fontFile: { ...fontFile, asset: "url(evil)" } }),
    text("e", { fontFamily: "Tide", fontFile: "abab" }),
    text("f", { fontFamily: "Tide", fontFile }, "rectangle"),
  ]).map(({ name }) => name);
  expect(names).toEqual(["Shore", "Tide"]);
});
