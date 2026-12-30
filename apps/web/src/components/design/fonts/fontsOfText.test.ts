import { DESIGN_FONTS, designFontNamed } from "@yunoo/shared/designFonts";
import { expect, it } from "vite-plus/test";

import { textStyle } from "../designText";
import { fontNamesIn, fontPatch } from "./fontsOfText";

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
    fontWeight: 400,
    runs: { b: { fontFamily: null, fontWeight: 400 } },
  });
  // Back to what a text is that names none, and what it has already is left alone.
  expect(fontPatch(props, DESIGN_FONTS[0]!)).toEqual({
    fontFamily: null,
    runs: { b: { fontFamily: null } },
  });
});
