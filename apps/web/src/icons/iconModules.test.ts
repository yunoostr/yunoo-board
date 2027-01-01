import * as Hugeicons from "@hugeicons/core-free-icons";
import { followIconStroke, type IconDrawing } from "@yunoo/client-runtime/icon-drawing";
import { expect, it } from "vite-plus/test";

import { compactDrawing, splitIcons } from "../../vite/iconModules";
import * as icons from "./index";
import source from "./index.ts?raw";

it("gives every icon a module of its own", () => {
  const split = splitIcons(source);
  expect(split.list).not.toContain("createIcon(");
  const names = Object.keys(icons).filter((name) => new RegExp(`const ${name} =`).test(source));
  expect([...split.icons.keys()].toSorted()).toEqual(names.toSorted());
  expect(split.icons.get("XIcon")).toBe(
    [
      'import Cancel01 from "@hugeicons/core-free-icons/Cancel01Icon";',
      'import { createIcon } from "./createIcon";',
      'export const XIcon = /* @__PURE__ */ createIcon("x", Cancel01);',
    ].join("\n"),
  );
  expect(split.icons.get("KeyboardIcon")).toContain(
    'import { KEYBOARD_DRAWING } from "@yunoo/client-runtime/icon-drawing";',
  );
});

// A shape as it is drawn: React's key aside, and its path to the hundredth of a unit.
const drawn = (drawing: IconDrawing) =>
  followIconStroke(drawing).map(([tag, { key: _key, d, ...shape }]) => [
    tag,
    {
      ...shape,
      d: String(d ?? "").replace(/\d+\.\d+/g, (value) => String(Number(Number(value).toFixed(2)))),
    },
  ]);

it("keeps every drawing of the family as it was, to the hundredth of a unit", () => {
  const family: Record<string, IconDrawing> = { ...Hugeicons };
  const changed = Object.entries(family).filter(([, drawing]) => {
    const written = drawing
      .map(([tag, shape]) => {
        const attributes = Object.entries(shape).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
        return `["${tag}", { ${attributes.join(", ")} }]`;
      })
      .join(",\n");
    const compact = new Function(`return [${compactDrawing(written)}]`)() as IconDrawing;
    return JSON.stringify(drawn(compact)) !== JSON.stringify(drawn(drawing));
  });
  expect(changed.map(([name]) => name)).toEqual([]);
});
