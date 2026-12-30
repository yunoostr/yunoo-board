import "@fontsource-variable/inter";
import { type DesignElement, DesignElementId } from "@yunoo/contracts";
import { createRef } from "react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";
import { DesignCanvas } from "../DesignCanvas";
import { designCamera } from "../designCameras";
import { designTree } from "../designTree";
import type { DesignPoint, DesignRect, DesignSize } from "../designView";
import { drawingSvg } from "./drawingSvg";
import { aloneBox, drawingPage, exportDrawing, isHidden } from "./exportDrawing";
import { paintPng, svgAddress } from "./exportFile";

type Props = DesignElement["props"];
const element = (id: string, type: string, parentId: string, props: Props): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: DesignElementId.make(parentId),
  order: `a${id.length}${id}`,
  type,
  version: 1,
  props,
});
const fill = (color: string, more: Props = {}) => ({
  base: { order: "a0", kind: "solid", color, ...more },
});
const stroke = (color: string, width: number, more: Props = {}) => ({
  base: { order: "a0", color, width, ...more },
});
const words = (text: string, more: Props = {}) => ({
  runs: { base: { order: "a0", text } },
  fills: fill("#1c2b4a"),
  ...more,
});
const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

const board = (id: string, more: Props = {}) =>
  element(id, "frame", "page", { ...at(20, 20, 300, 200), fills: fill("#e8f1ef"), ...more });

/** One drawing for each kind of thing the canvas draws, each under one element. */
const DRAWINGS: Record<string, ReadonlyArray<DesignElement>> = {
  boxes: [
    board("boxes", { corners: { topLeft: 24, topRight: 0, bottomRight: 60, bottomLeft: 8 } }),
    element("a", "rectangle", "boxes", {
      ...at(20, 20, 90, 60),
      fills: {
        ...fill("#ffb400"),
        over: { order: "a1", kind: "solid", color: "#0033ff", opacity: 0.3 },
      },
      strokes: stroke("#112233", 6),
      corners: { topLeft: 12, topRight: 12, bottomRight: 12, bottomLeft: 12 },
    }),
    element("bb", "rectangle", "boxes", {
      ...at(140, 20, 90, 60),
      fills: fill("#ff5a4680"),
      strokes: stroke("#0b5c5c", 8, { align: "outside" }),
    }),
    element("ccc", "ellipse", "boxes", {
      ...at(30, 110, 120, 60),
      fills: fill("#0b5c5c"),
      strokes: stroke("#ffb400", 10, { align: "inside" }),
      opacity: 0.6,
    }),
  ],
  dashes: [
    board("dashes"),
    element("a", "rectangle", "dashes", {
      ...at(20, 20, 90, 60),
      strokes: stroke("#112233", 4, { style: "dashed" }),
    }),
    element("bb", "rectangle", "dashes", {
      ...at(140, 20, 90, 60),
      strokes: stroke("#112233", 6, { style: "dotted" }),
    }),
    element("ccc", "ellipse", "dashes", {
      ...at(20, 110, 90, 60),
      strokes: stroke("#112233", 4, { style: "dashed" }),
    }),
    element("dddd", "rectangle", "dashes", {
      ...at(140, 110, 90, 60),
      strokes: stroke("#112233", 4, { style: "dashed" }),
      corners: { topLeft: 16, topRight: 16, bottomRight: 16, bottomLeft: 16 },
    }),
  ],
  outlines: [
    board("outlines"),
    element("a", "star", "outlines", {
      ...at(20, 20, 100, 100),
      fills: fill("#ffb400"),
      strokes: stroke("#112233", 4),
    }),
    element("bb", "polygon", "outlines", {
      ...at(150, 20, 100, 80),
      sides: 3,
      fills: fill("#0b5c5c"),
      strokes: stroke("#ff5a46", 6, { style: "dashed" }),
    }),
    element("ccc", "line", "outlines", {
      ...at(30, 150, 180, 0),
      rotation: -8,
      start: "arrow",
      end: "arrow",
      strokes: stroke("#1c2b4a", 3),
    }),
    element("dddd", "path", "outlines", {
      ...at(220, 120, 60, 60),
      data: "M0,30C0,0 60,0 60,30L30,60Z",
      fills: fill("#7a5cff"),
      strokes: stroke("#112233", 2),
    }),
  ],
  texts: [
    board("texts"),
    element("a", "text", "texts", {
      ...at(16, 12, 260, 60),
      ...words("Low tide at 15:40, back before the sea comes in again", {
        fontSize: 20,
        fontWeight: 700,
        grow: "height",
      }),
    }),
    element("bb", "text", "texts", {
      ...at(16, 80, 120, 60),
      fills: fill("#0b5c5c"),
      align: "center",
      verticalAlign: "middle",
      runs: {
        one: { order: "a0", text: "Two " },
        two: { order: "a1", text: "looks", color: "#ff5a46", fontWeight: 800, fontSize: 24 },
        six: { order: "a2", text: " in\none text", decoration: "underline" },
      },
    }),
    element("ccc", "text", "texts", {
      ...at(150, 80, 140, 60),
      ...words("every word is  spaced out here", {
        transform: "uppercase",
        letterSpacing: 0.1,
        fontSize: 13,
        align: "end",
        lineHeight: 1.6,
      }),
    }),
    element("dddd", "text", "texts", {
      ...at(16, 150, 260, 40),
      ...words("It leans, and it fills its lines from one edge to the other one", {
        italic: true,
        align: "justify",
        fontSize: 14,
      }),
    }),
  ],
  turned: [
    board("turned", { rotation: 17, ...at(60, 60, 240, 160), strokes: stroke("#112233", 4) }),
    element("a", "rectangle", "turned", {
      ...at(180, 100, 120, 100),
      fills: fill("#ff5a46"),
      rotation: 30,
    }),
    element("bb", "text", "turned", {
      ...at(20, 20, 150, 40),
      ...words("Turned with it", { fontSize: 22, rotation: -10 }),
    }),
    element("ccc", "group", "turned", { ...at(20, 90, 80, 40), opacity: 0.5 }),
    element("dddd", "ellipse", "ccc", { ...at(0, 0, 60, 40), fills: fill("#0b5c5c") }),
    element("eeeee", "rectangle", "ccc", { ...at(30, 10, 60, 40), fills: fill("#ffb400") }),
    element("ffffff", "rectangle", "turned", {
      ...at(0, 0, 200, 200),
      fills: fill("#000000"),
      hidden: true,
    }),
  ],
  past: [
    board("past", { overflow: true, ...at(60, 60, 200, 120) }),
    element("a", "ellipse", "past", { ...at(-30, -20, 90, 90), fills: fill("#ff5a46") }),
    element("bb", "frame", "past", {
      ...at(150, 60, 100, 90),
      fills: fill("#0b5c5c"),
      corners: { topLeft: 20, topRight: 20, bottomRight: 20, bottomLeft: 20 },
    }),
    element("ccc", "rectangle", "bb", { ...at(40, 40, 100, 100), fills: fill("#ffb400") }),
  ],
};
const PAGE = { width: 400, height: 300 };

const treeOf = (drawn: ReadonlyArray<DesignElement>) => {
  const elements = new Map(drawn.map((each) => [each.id as string, each]));
  return { elements, tree: designTree(elements, "page", 0) };
};

async function pixels(address: string, { width, height }: DesignSize, from?: DesignPoint) {
  const image = new Image();
  image.src = address;
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  if (from === undefined) context.drawImage(image, 0, 0, width, height);
  else context.drawImage(image, -from.x, -from.y);
  return context.getImageData(0, 0, width, height).data;
}
function blobAddress(blob: Blob) {
  const url = URL.createObjectURL(blob);
  return { url, [Symbol.dispose]: () => URL.revokeObjectURL(url) };
}
interface Word extends DesignRect {
  readonly text: string;
}
/** Each word under `root` and where it is, in units from its corner. */
function wordsIn(root: Element, corner: DesignPoint, scale: number): ReadonlyArray<Word> {
  const words: Array<Word> = [];
  const letters = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (letters.nextNode()) {
    const node = letters.currentNode as Text;
    if (node.parentElement!.closest("style, title") !== null) continue;
    for (const { 0: text, index } of node.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + text.length);
      const { x, y, width, height } = range.getBoundingClientRect();
      words.push({
        text: text.toLowerCase(),
        x: (x - corner.x) / scale,
        y: (y - corner.y) / scale,
        width: width / scale,
        height: height / scale,
      });
    }
  }
  return words;
}
/** The words of a file, laid out by this browser. */
function wordsOfFile(svg: string): ReadonlyArray<Word> {
  const host = document.createElement("div");
  Object.assign(host.style, { position: "fixed", left: "0", top: "0" });
  document.body.append(host);
  try {
    const { documentElement } = new DOMParser().parseFromString(svg, "image/svg+xml");
    host.attachShadow({ mode: "open" }).append(documentElement);
    return wordsIn(documentElement, documentElement.getBoundingClientRect(), 1);
  } finally {
    host.remove();
  }
}
/** Every word on the same line and at the same place: less than half a pixel of the image beside. */
function expectSameWords(found: ReadonlyArray<Word>, shown: ReadonlyArray<Word>) {
  expect(found.map(({ text }) => text)).toEqual(shown.map(({ text }) => text));
  found.forEach((word, index) => {
    for (const side of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(word[side] - shown[index]![side]), `${side} of ${word.text}`).toBeLessThan(
        0.25,
      );
    }
  });
}

/** The share of pixels off by more than a quarter: a smoothed slanted edge differs by a shade. */
function offShare(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let off = 0;
  for (let at = 0; at < a.length; at += 4) {
    if ([0, 1, 2].some((part) => Math.abs(a[at + part]! - b[at + part]!) > 64)) off++;
  }
  return (4 * off) / a.length;
}

const drawingOf = (drawn: ReadonlyArray<DesignElement>, id: string) => {
  const { tree } = treeOf(drawn);
  const node = tree.nodes.get(id)!;
  return exportDrawing(node, aloneBox(tree, node));
};

it.each(Object.keys(DRAWINGS))("exports %s as the canvas shows them", async (name) => {
  await document.fonts.load('16px "Inter Variable"', "abc");
  await page.viewport(1000, 800);
  const { elements, tree } = treeOf(DRAWINGS[name]!);
  const drawing = await drawingOf(DRAWINGS[name]!, name);
  const { area, size } = drawing;
  const camera = designCamera(`export-${name}`);
  camera.set({ x: PAGE.width / 2, y: PAGE.height / 2, zoom: 2 }, { saved: false });
  const paper = { width: PAGE.width * 2, height: PAGE.height * 2 };
  await using screen = await render(
    <div data-testid="paper" style={{ position: "relative", background: "#ffffff", ...paper }}>
      {/* What the canvas adds around a frame, which is not part of the drawing. And letters without
          the colored edges that some machines give those on an opaque ground: an image has none. */}
      <style>
        {`[data-design-label]{visibility:hidden}.shadow-md{box-shadow:none!important}
          [data-testid=paper]>*{will-change:transform}`}
      </style>
      <DesignCanvas
        ref={createRef()}
        camera={camera}
        elements={elements}
        tree={tree}
        revision={1}
        selectedIds={[]}
        isAdding={false}
        tool="hand"
        canEdit={false}
        size={paper}
        onResize={() => {}}
        onSelect={() => {}}
        onChange={() => {}}
        onMenu={() => {}}
        onDrawn={() => {}}
        onWrite={() => {}}
        frameName="Frame"
        renderSize={() => null}
      />
    </div>,
  );
  await expect.poll(() => document.querySelector(`[data-design-element="${name}"]`)).not.toBeNull();
  const shot = await page.screenshot({ element: screen.getByTestId("paper"), save: false });
  // Where the drawing alone is on the page: a turned one keeps its middle, an upright one its corner.
  const { x, y, width, height, rotation } = tree.nodes.get(name)!.box;
  const from =
    rotation === 0 ? { x, y } : { x: Math.floor(x + width / 2), y: Math.floor(y + height / 2) };
  const drawnAt = document.querySelector(`[data-design-element="${name}"]`)!;
  const paperAt = screen.getByTestId("paper").element().getBoundingClientRect();
  const corner = { x: paperAt.x + (from.x + area.x) * 2, y: paperAt.y + (from.y + area.y) * 2 };
  const words = wordsIn(drawnAt, corner, 2);
  for (const file of [drawingPage(drawing), drawingSvg(drawing)]) {
    expectSameWords(wordsOfFile(file), words);
  }
  const pixelSize = { width: size.width * 2, height: size.height * 2 };
  const shown = await pixels(`data:image/png;base64,${shot}`, pixelSize, {
    x: (from.x + area.x) * 2,
    y: (from.y + area.y) * 2,
  });
  const png = await paintPng(drawingPage(drawing), size, 2, "#ffffff");
  using address = blobAddress(png);
  expect(offShare(shown, await pixels(address.url, pixelSize))).toBeLessThan(0.0005);
  // Other shapes than CSS boxes, so a smoothed edge or a dash may be a little beside.
  const svg = await pixels(svgAddress(drawingSvg(drawing)), pixelSize);
  expect(offShare(shown, svg)).toBeLessThan(name === "dashes" ? 0.02 : 0.005);
});

it("gives a text alone the size it has on the canvas, and room for letters that go past", async () => {
  const sizeOf = async (props: Props) =>
    (await drawingOf([element("a", "text", "page", { ...at(0, 0, 120, 29), ...props })], "a")).size;
  expect(await sizeOf(words("Low tide", { fontSize: 24 }))).toMatchObject({
    width: 120,
    height: 29,
  });
  const tight = await sizeOf(words("Éj", { fontSize: 60, lineHeight: 0.4 }));
  expect(tight.height).toBeGreaterThan(50);
});

it("leaves no room for a group's own box, which stays behind when what it holds is moved", async () => {
  const group = element("group", "group", "page", at(0, 0, 200, 100));
  const box = { ...at(150, 20, 40, 30), fills: fill("#0b5c5c") };
  const drawing = await drawingOf([group, element("a", "rectangle", "group", box)], "group");
  expect(drawing.size).toMatchObject({ width: 40, height: 30 });
});

it("takes a group with nothing left to see for a hidden one", () => {
  const isGroupHidden = (hidden: boolean) => {
    const drawn = [
      element("group", "group", "page", at(0, 0, 200, 100)),
      element("a", "rectangle", "group", { ...at(0, 0, 40, 30), hidden }),
    ];
    const tree = designTree(new Map(drawn.map((each) => [each.id, each])), "page", 0);
    return isHidden(tree, tree.nodes.get("group")!);
  };
  expect([isGroupHidden(false), isGroupHidden(true)]).toEqual([false, true]);
});

const TAGS = ["svg", "title", "style", "g", "path", "ellipse", "text", "clipPath"];
const MARKUP = `</text></title><script>alert(1)</script><a href="https://example.invalid">&"'`;

it("writes what someone typed as text, and nothing that runs or loads", async () => {
  const svg = drawingSvg(
    await drawingOf(
      [
        board("root", { name: MARKUP, ...at(0, 0, 200, 100) }),
        element("a", "text", "root", {
          name: `${MARKUP}\u0000\ud800`,
          ...at(0, 0, 180, 60),
          ...words(`${MARKUP}\u0001\ud800`, {
            fontFamily: `x"; src: url(https://example.invalid)`,
          }),
        }),
        element("bb", "star", "root", {
          name: MARKUP,
          ...at(100, 50, 90, 90),
          fills: fill("#ffb400"),
        }),
      ],
      "root",
    ),
  );
  const file = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(file.querySelector("parsererror")).toBeNull();
  for (const each of file.querySelectorAll("*")) {
    expect(TAGS).toContain(each.tagName);
    for (const { name, value } of each.attributes) {
      expect(name).not.toMatch(/^on|href|^src$|^style$/i);
      if (name === "clip-path") expect(value).toBe("url(#clip-1)");
    }
  }
  expect(file.querySelector("title")!.textContent).toBe(MARKUP);
  const written = [...file.querySelectorAll("text")].map(({ textContent }) => textContent);
  expect(written.join("").replaceAll(" ", "")).toBe(MARKUP.replaceAll(" ", ""));
  const addresses = file.querySelector("style")!.textContent.match(/url\((?!data:font)/g);
  expect(addresses).toBeNull();
});

const say = (id: string, parent: string, text: string, place: Props) =>
  element(id, "text", parent, { ...at(0, 0, 120, 20), ...words(text), ...place });

it("holds no text that every frame around it cuts away, turned or round ones included", async () => {
  const drawing = await drawingOf(
    [
      board("root", at(0, 0, 200, 100)),
      say("a", "root", "Seen", { x: 10, y: 10 }),
      say("bb", "root", "Below", { x: 10, y: 105 }),
      // Its upright bounds reach the frame, its letters do not.
      say("ccc", "root", "Beside", { x: 150, y: 110, rotation: -45 }),
      // Inside the frame that holds it, which is itself past the edge there.
      element("dddd", "frame", "root", { ...at(150, 40, 200, 50), fills: fill("#ffb400") }),
      say("eeeee", "dddd", "Farther", { x: 90, y: 10 }),
      // In the corner that a round frame does not have.
      element("ffffff", "frame", "root", {
        ...at(100, 0, 90, 90),
        corners: { topLeft: 45, topRight: 45, bottomRight: 45, bottomLeft: 45 },
      }),
      say("ggggggg", "ffffff", "i", { x: 1, y: 0, fontSize: 9 }),
      // A frame that cuts nothing leaves the cutting to the one around it.
      element("hhhhhhhh", "frame", "root", { ...at(0, 60, 50, 20), overflow: true }),
      say("iiiiiiiii", "hhhhhhhh", "Shown", { x: 60, y: 0 }),
      say("jjjjjjjjjj", "hhhhhhhh", "Under", { x: 0, y: 60 }),
    ],
    "root",
  );
  const written = wordsOfFile(drawingSvg(drawing)).map(({ text }) => text);
  expect(written.toSorted()).toEqual(["seen", "shown"]);
  expect(drawing.shown.isTextCut).toBe(false);
});

it("keeps a text that is cut in part whole, and knows of it", async () => {
  const { shown, ...drawing } = await drawingOf(
    [
      board("root", at(0, 0, 60, 40)),
      say("a", "root", "Halfway through", { x: 10, y: 10, width: 200 }),
    ],
    "root",
  );
  expect(drawingSvg({ ...drawing, shown })).toContain("Halfway through");
  expect(shown.isTextCut).toBe(true);
});

it("holds no transparent part and no layer name but that of the file", async () => {
  const svg = drawingSvg(
    await drawingOf(
      [
        board("root", { name: "Poster" }),
        say("a", "root", "Seen", { name: "Secret name" }),
        say("bb", "root", "Clear", { y: 30, opacity: 0 }),
        element("ccc", "group", "root", { opacity: 0 }),
        say("dddd", "ccc", "Clear", { y: 60 }),
        say("eeeee", "root", "Clear", { y: 90, fills: fill("#1c2b4a", { opacity: 0 }) }),
        say("ffffff", "root", "Clear", { y: 120, fills: fill("#1c2b4a00") }),
        element("secret-id", "frame", "root", { ...at(0, 0, 9, 9), name: "Secret frame" }),
        say("ggggggg", "secret-id", "x", {}),
      ],
      "root",
    ),
  );
  expect(svg).toContain("Seen");
  expect(svg).toContain("<title>Poster</title>");
  expect(svg).not.toMatch(/Clear|secret/i);
});

it("leaves out what is hidden, and says which fonts the file does not hold", async () => {
  const drawing = await drawingOf(
    [
      board("root"),
      element("a", "text", "root", {
        ...at(0, 0, 200, 40),
        ...words("Tide 潮", { fontFamily: "No Such Font" }),
      }),
      element("bb", "text", "root", {
        ...at(0, 50, 200, 40),
        ...words("Secret", { fontFamily: "Hidden Font" }),
        hidden: true,
      }),
      element("ccc", "group", "root", { hidden: true }),
      element("dddd", "text", "ccc", { ...at(0, 90, 200, 40), ...words("Deep") }),
    ],
    "root",
  );
  const svg = drawingSvg(drawing);
  expect(svg).toContain("Tide");
  for (const file of [svg, drawingPage(drawing)]) expect(file).not.toMatch(/Secret|Deep/);
  expect(drawing.fonts).toMatchObject({
    named: ["No Such Font"],
    missing: ["No Such Font"],
    strays: "潮",
  });
});
