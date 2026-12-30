import { DESIGN_FONTS } from "@yunoo/shared/designFonts";
import { expect, it } from "vite-plus/test";

import { measuredText } from "../designText";
import "./designFontFiles";
import { loadDesignFont } from "./designFonts";

const TEXT =
  "The tide goes out twice a day, and the path to the island dries for three hours. Prenez la route de la pointe avant midi, le retour se fait par la plage. Low tide 10:42";

it.each(DESIGN_FONTS)("the server reckons with letters as wide as those of $name", async (font) => {
  await loadDesignFont(font, TEXT);
  const props = { fontFamily: font.name, runs: { base: { order: "a0", text: TEXT } } };
  const { width } = measuredText({ ...props, fontSize: 100 }, null);
  expect(Math.abs(width / 100 / TEXT.length / font.letter - 1)).toBeLessThan(0.05);
});
