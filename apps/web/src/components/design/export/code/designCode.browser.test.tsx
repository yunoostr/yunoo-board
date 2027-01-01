import tideFile from "@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2?url";
import { type DesignElement, DesignElementId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { designTree } from "../../designTree";
import { importedFont } from "../../fonts/designFonts";
import { readImportedFont } from "../../fonts/importedFonts";
import "../../fonts/designFontFiles";
import { exportDrawing } from "../exportDrawing";
import { aloneBox } from "../measureDrawing";
import { ofHtml, ofReact } from "./codeTest";
import { htmlCode, reactCode } from "./codeText";
import { codeTree } from "./codeTree";

type Props = DesignElement["props"];
const element = (id: string, type: string, parentId: string, props: Props): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: DesignElementId.make(parentId),
  order: `a${id.length}${id}`,
  type,
  version: 1,
  props,
});
const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const fills = (color: string) => ({ base: { order: "a0", kind: "solid", color } });
const words = (text: string, more: Props = {}) => ({
  runs: { base: { order: "a0", text } },
  fills: fills("#1c2b4a"),
  ...more,
});

const nodeOf = (drawn: ReadonlyArray<DesignElement>) => {
  const tree = designTree(new Map(drawn.map((each) => [each.id, each])), "page", 0);
  return { tree, node: tree.nodes.get(drawn[0]!.id)! };
};
async function codeOf(drawn: ReadonlyArray<DesignElement>, name = "Card") {
  const { tree, node } = nodeOf(drawn);
  const code = codeTree(await exportDrawing(node, aloneBox(tree, node)));
  const written = { html: htmlCode(code, name), react: reactCode(code, name) };
  return { code, ...written, made: [ofHtml(written.html), await ofReact(written.react)] };
}

/** Puts it on the page, in as much width as it is given. */
function shownIn(made: HTMLElement, width: number) {
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:0;top:0;width:${width}px`;
  host.append(made);
  document.body.append(host);
  return { [Symbol.dispose]: () => host.remove() };
}
const rectOf = (shown: Element) => {
  const { x, y, width, height } = shown.getBoundingClientRect();
  return { x, y, width, height };
};

const PADDING = { top: 16, right: 16, bottom: 16, left: 16 };
const BOX = { strokes: { base: { order: "a0", color: "#112233", width: 2, style: "dashed" } } };
/** A photo, a title and a text that take the width there is, and two buttons side by side. */
const card = (width: number, more: Props = {}) => [
  element("card", "frame", "page", {
    ...at(0, 0, width, 100),
    fills: fills("#ffffff"),
    sizing: { vertical: "hug" },
    layout: { mode: "column", gap: 12, padding: PADDING },
    ...more,
  }),
  element("a", "rectangle", "card", {
    ...at(0, 0, 50, 90),
    fills: fills("#0b5c5c"),
    sizing: { horizontal: "fill" },
  }),
  element("bb", "text", "card", {
    ...at(0, 0, 50, 20),
    ...words("The path to the point is covered twice a day, so look at the tide first", {
      grow: "height",
      lineHeight: 1.25,
    }),
    sizing: { horizontal: "fill" },
  }),
  element("ccc", "frame", "card", {
    ...at(0, 0, 50, 40),
    sizing: { horizontal: "fill" },
    layout: { mode: "row", gap: 8, padding: {} },
  }),
  element("dddd", "star", "ccc", {
    ...at(0, 0, 60, 40),
    fills: fills("#ffb400"),
    sizing: { horizontal: "fill" },
  }),
  element("eeeee", "rectangle", "ccc", {
    ...at(0, 0, 40, 30),
    fills: fills("#ff5a46"),
    rotation: 20,
  }),
];

/** The boxes of the elements, in the order they were drawn: what has a room of its own or a color. */
const placesIn = (made: HTMLElement) => {
  const [photo, text, row] = [...made.querySelectorAll(":scope > *, :scope > div > *")].filter(
    (each) => each.localName === "div" && (each as HTMLElement).style.flex !== "",
  );
  return [made, photo, text, row, ...row!.children].map((each) => rectOf(each!));
};

it.each([{}, BOX])("lets a frame that lays out take the width of the page %#", async (more) => {
  const { code, made } = await codeOf(card(320, more));
  expect(code.isFluid).toBe(true);
  for (const shown of made) {
    for (const width of [600, 320, 200]) {
      using _ = shownIn(shown, width);
      // Laid out by the app at that width. It never takes more than it was drawn with.
      const { tree } = nodeOf(card(Math.min(320, width), more));
      const [box, a, bb, ccc, dddd, eeeee] = ["card", "a", "bb", "ccc", "dddd", "eeeee"].map(
        (id) => tree.nodes.get(id)!.box,
      );
      const places = placesIn(shown);
      const near = (found: (typeof places)[number], x: number, y: number, size: Props) => {
        for (const [side, length] of Object.entries({ x, y, ...size })) {
          expect(
            Math.abs(found[side as "x"] - (length as number)),
            `${side} ${width}`,
          ).toBeLessThan(1);
        }
      };
      near(places[0]!, 0, 0, { width: box!.width, height: box!.height });
      near(places[1]!, a!.x, a!.y, { width: a!.width, height: a!.height });
      near(places[2]!, bb!.x, bb!.y, { width: bb!.width, height: bb!.height });
      near(places[3]!, ccc!.x, ccc!.y, { width: ccc!.width, height: ccc!.height });
      near(places[4]!, ccc!.x + dddd!.x, ccc!.y + dddd!.y, { width: dddd!.width });
      // The room of a turned one is that of the box around it.
      const [middle, room] = [ccc!.x + eeeee!.x + eeeee!.width / 2, places[5]!];
      expect(Math.abs(room.x + room.width / 2 - middle)).toBeLessThan(1);
    }
  }
});

it("keeps what was put by hand where it is, and says so", async () => {
  const free = [
    element("free", "frame", "page", { ...at(5, 5, 200, 100), fills: fills("#ffffff") }),
    element("a", "rectangle", "free", { ...at(20, 30, 50, 40), fills: fills("#0b5c5c") }),
  ];
  const { code, made } = await codeOf(free);
  expect(code.isFluid).toBe(false);
  for (const shown of made) {
    using _ = shownIn(shown, 100);
    expect(rectOf(shown)).toEqual(at(0, 0, 200, 100));
    expect(rectOf(shown.firstElementChild!)).toEqual(at(20, 30, 50, 40));
  }
  const [frame, ...held] = card(320);
  const group = element("ffffff", "group", "card", at(0, 0, 50, 40));
  const inside = element("ggggggg", "rectangle", "ffffff", {
    ...at(0, 0, 50, 40),
    fills: fills("#ff0000"),
  });
  const mixed = await codeOf([frame!, ...held, group, inside]);
  expect(mixed.code).toMatchObject({ isFluid: true, hasFixedParts: true });
});

const fluid = { sizing: { horizontal: "fill" } };
const tinted = (more: Props) => ({ ...at(0, 0, 300, 40), fills: fills("#0b5c5c"), ...more });
const label = (more: Props) => ({ ...at(0, 0, 300, 40), ...words("Low tide at noon"), ...more });
it.each([
  ["two columns with a width of their own", "row", "rectangle", tinted({}), true],
  ["texts as wide as their words", "row", "text", label({ grow: "width" }), true],
  ["columns that share the width", "row", "rectangle", tinted(fluid), false],
  ["turned ones in a column", "column", "rectangle", tinted({ ...fluid, rotation: 20 }), true],
  ["texts that wrap", "column", "text", label({ ...fluid, grow: "height" }), false],
])("says whether %s keep it on a narrow page", async (_, mode, type, props, keeps) => {
  const { code, made } = await codeOf([
    element("root", "frame", "page", {
      ...at(0, 0, 600, 40),
      fills: fills("#ffffff"),
      sizing: { vertical: "hug" },
      layout: { mode, gap: 0, padding: {} },
    }),
    element("a", type, "root", props),
    element("bb", type, "root", props),
  ]);
  expect(code).toMatchObject({ isFluid: true, hasFixedParts: keeps });
  for (const shown of made) {
    using _shown = shownIn(shown, 100);
    // It is laid out as it was drawn, past the frame if it has to be.
    expect(shown.scrollWidth > 100).toBe(keeps);
  }
});

it("does not grow a frame that cuts what it holds", async () => {
  const [frame, ...held] = card(320, { height: 60, sizing: {} });
  const { made } = await codeOf([frame!, ...held]);
  for (const shown of made) {
    using _ = shownIn(shown, 320);
    expect(rectOf(shown)).toEqual(at(0, 0, 320, 60));
  }
});

it.each(["", "One\n", "One\n\n"])("gives the empty lines of %j their height", async (text) => {
  const drawn = [
    element("root", "frame", "page", {
      ...at(0, 0, 200, 10),
      sizing: { vertical: "hug" },
      layout: { mode: "column", gap: 0, padding: PADDING },
    }),
    element("a", "text", "root", {
      ...at(0, 0, 100, 20),
      ...words(text, { grow: "height", fontSize: 40, lineHeight: 1.5 }),
    }),
    // It has no place in the drawing, so it says nothing of the height.
    element("bb", "rectangle", "root", { ...at(0, 900, 50, 50), hidden: true }),
  ];
  const { made } = await codeOf(drawn);
  const { height } = nodeOf(drawn).node.box;
  expect(height).toBeGreaterThan(90);
  for (const shown of made) {
    using _ = shownIn(shown, 200);
    expect(rectOf(shown).height).toBeCloseTo(height, 0);
  }
});

it("holds no word that the drawing does not show, and keeps the room it takes", async () => {
  const [frame, photo, text, ...held] = card(320);
  const clear = { ...text!, props: { ...text!.props, ...words("Secret one"), opacity: 0 } };
  const { html, react, made } = await codeOf([
    { ...frame!, props: { ...frame!.props, name: "Secret name" } },
    photo!,
    clear,
    ...held,
    element("ffffff", "frame", "card", { ...at(0, 0, 100, 20), fills: fills("#0b5c5c") }),
    element("ggggggg", "text", "ffffff", { ...at(0, 30, 90, 20), ...words("Secret two") }),
  ]);
  for (const code of [html, react]) expect(code).not.toContain("Secret");
  const { tree } = nodeOf([frame!, photo!, clear, ...held]);
  for (const shown of made) {
    using _ = shownIn(shown, 320);
    expect(rectOf(shown).height).toBeCloseTo(tree.nodes.get("card")!.box.height + 32, 0);
  }
});

const TAGS =
  "div span svg path linearGradient stop filter feColorMatrix feOffset feGaussianBlur feMerge feMergeNode".split(
    " ",
  );
const HOSTILE = [
  `</div></title></script><script>globalThis.wasRun = true</script><img src=x onerror="globalThis.wasRun=true">`,
  `"}}</span>{globalThis.wasRun = true}<b style={{`,
  "`${globalThis.wasRun = true}` */ --> <!-- &lt;b&gt; &#60;",
  `'; background: url(https://example.invalid/a); x: "`,
  '\\u003cscript> \\" \\',
  "Two\nlines\u2028and \u202Eturned\u00a0",
  "url(image:0) url(#x) image:0",
];

it.each(HOSTILE)("writes %j as text, whoever typed it", async (text) => {
  const { html, react, made } = await codeOf(
    [
      element("root", "frame", "page", {
        name: text,
        ...at(0, 0, 300, 200),
        layout: { mode: "column", gap: 4, padding: PADDING },
      }),
      element("a", "text", "root", {
        name: text,
        ...at(0, 0, 200, 60),
        ...words(text, { fontFamily: text, color: text }),
      }),
      element("bb", "text", "root", {
        ...at(0, 0, 200, 60),
        ...words(text, { list: "bullet", fontFamily: `x"; src: url(https://example.invalid)` }),
      }),
      element("ccc", "star", "root", {
        name: text,
        ...at(0, 0, 90, 90),
        fills: {
          [text]: {
            order: "a0",
            kind: "linear",
            from: { x: 0, y: 0 },
            to: { x: 1, y: 0 },
            stops: { [text]: { at: 0, color: "#ff0000" }, b: { at: 1, color: "#0033ff" } },
          },
        },
        effects: {
          [text]: { order: "a0", kind: "shadow", x: 2, y: 2, blur: 4, color: "#00000080" },
          b: { order: "a1", kind: "shadow", x: 4, y: 2, blur: 4, color: "#00000080" },
        },
      }),
    ],
    text,
  );
  // The parser reads \n for what the page shows as one line.
  const typed = text.replaceAll(/\r\n?/g, "\n");
  const page = new DOMParser().parseFromString(html, "text/html");
  expect(page.title).toBe(typed.replace(/[\t\n\f\r ]+/g, " ").replace(/^ | $/g, ""));
  expect(page.head.children).toHaveLength(3);
  expect(page.body.children).toHaveLength(1);
  for (const shown of made) {
    const all = [shown, ...shown.querySelectorAll("*")];
    expect(all.length).toBeGreaterThan(8);
    for (const each of all) {
      expect(TAGS).toContain(each.localName);
      for (const { name, value } of each.attributes) {
        expect(name).not.toMatch(/^on|href|^src$|^class/i);
        // Only parts of this code, by a name that says nothing.
        for (const [address] of value.matchAll(/url\([^)]*\)/g)) {
          expect(address).toMatch(/^url\("?#art-[a-z0-9]+-\d+"?\)$/);
        }
      }
    }
    const written = [...shown.querySelectorAll("span")].map(({ textContent }) => textContent);
    expect(written.length).toBeGreaterThan(1);
    expect(written.join("")).toBe(typed + typed.replaceAll("\n", ""));
  }
  expect(react.match(/^export default function [A-Z][A-Za-z0-9]*\(\) \{$/gm)).toHaveLength(1);
  expect("wasRun" in globalThis).toBe(false);
});

it("names an imported font as other apps know it, whatever that name says", async () => {
  const fontFile = { asset: "e".repeat(64), lightest: 400, heaviest: 400 };
  const name = `Ti"de'; color: red } </style>\n<b>\\`;
  await readImportedFont(importedFont(name, fontFile), async () => ({
    bytes: await (await fetch(tideFile)).arrayBuffer(),
    mimeType: "font/woff2",
  }));
  const said = words("Low tide", { fontFamily: name, fontFile });
  const { html, react, made } = await codeOf([
    element("a", "text", "page", { ...at(0, 0, 200, 40), ...said }),
  ]);
  expect(`${html}${react}`).not.toContain("design-font-");
  for (const shown of made) {
    expect(shown.textContent?.trim()).toBe("Low tide");
    const styles = [shown, ...shown.querySelectorAll<HTMLElement>("*")].map(({ style }) => style);
    expect(styles.map(({ fontFamily }) => fontFamily).find((family) => family !== "")).toMatch(
      /^"Tide'; color: red } <\/style><b>", "Inter Variable"/,
    );
    expect(styles.map(({ color }) => color)).not.toContain("red");
  }
});

it("keeps the names of the saved colors, each with its value in light and in dark frames", async () => {
  const follows = (id: string, color = "#000000") => ({
    base: { order: "a0", kind: "solid", color, colorId: id },
  });
  const { html, react, made } = await codeOf([
    element("board", "frame", "page", { ...at(0, 0, 200, 100), fills: follows("s") }),
    element("night", "frame", "board", {
      ...at(100, 0, 100, 100),
      colorMode: "dark",
      fills: follows("s"),
      strokes: { base: { order: "a0", color: "#112233", width: 2 } },
    }),
    element("words", "text", "night", {
      ...at(0, 0, 90, 20),
      ...words("Low tide"),
      fills: follows("ink", "#00000080"),
    }),
    element("s", "color", "library", { name: "Sable d’été", light: "#fff1e0", dark: "#101820" }),
    element("ink", "color", "library", { name: "Sable d'ete", light: "#112233" }),
  ]);
  for (const code of [html, react]) {
    expect(code).toContain("var(--sable-d-ete)");
    expect(code).toContain("color-mix(in srgb, var(--sable-d-ete-2) 50%, transparent)");
    // Not saved: it only looks the same.
    expect(code).toContain("#112233 solid 2px");
  }
  for (const shown of made) {
    using _ = shownIn(shown, 200);
    const [board, night] = [shown, shown.querySelector("div")!];
    expect(getComputedStyle(board).backgroundColor).toBe("rgb(255, 241, 224)");
    expect(getComputedStyle(night).backgroundColor).toBe("rgb(16, 24, 32)");
    expect(night.style.outline).toContain("rgb(17, 34, 51)");
  }
});
