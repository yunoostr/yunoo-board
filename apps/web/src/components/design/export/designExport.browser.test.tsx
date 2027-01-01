import { type DesignElement, DesignElementId } from "@yunoo/contracts";
import cffFile from "katex/src/fonts/lib/Extra.otf?url";
import ttfFile from "katex/dist/fonts/KaTeX_Main-Regular.ttf?url";
import woffFile from "katex/dist/fonts/KaTeX_Main-Regular.woff?url";
import woff2File from "katex/dist/fonts/KaTeX_Main-Regular.woff2?url";
import tideFile from "@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2?url";
import { DESIGN_FONTS } from "@yunoo/shared/designFonts";
import { createRef } from "react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { openPdf } from "~/components/files/pdfDocument";
import { render } from "../../../../test/render";
import { importedFont } from "../fonts/designFonts";
import { readImportedFont } from "../fonts/importedFonts";
import { DesignCanvas } from "../DesignCanvas";
import { designCamera } from "../designCameras";
import { designTree } from "../designTree";
import type { DesignPoint, DesignRect, DesignSize } from "../designView";
import { keepImage } from "../images/imageStore";
import "../fonts/designFontFiles";
import { ofHtml, ofReact } from "./code/codeTest";
import { htmlCode, reactCode } from "./code/codeText";
import { codeTree } from "./code/codeTree";
import { drawingSvg } from "./drawingSvg";
import { drawingPage, exportDrawing } from "./exportDrawing";
import { paintPng, svgAddress } from "./exportFile";
import { aloneBox, isHidden } from "./measureDrawing";
import { drawingPdf } from "./pdf/drawingPdf";
import { type ExportPaper, sheetOf } from "./pdf/paper";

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
const round = (radius: number) => ({
  topLeft: radius,
  topRight: radius,
  bottomRight: radius,
  bottomLeft: radius,
});
const gradient = (kind: string, from: DesignPoint, to: DesignPoint, colors: string[]) => ({
  order: "a0",
  kind,
  from: { ...from },
  to: { ...to },
  stops: Object.fromEntries(
    colors.map((color, index) => [`s${index}`, { at: index / (colors.length - 1), color }]),
  ),
});
const shadow = (order: string, x: number, y: number, blur: number, color: string, more = {}) => ({
  order,
  kind: "shadow",
  x,
  y,
  blur,
  color,
  ...more,
});
const tideFont = { asset: "c".repeat(64), lightest: 400, heaviest: 400 };
const readTide = () =>
  readImportedFont(importedFont("Tide", tideFont), async () => ({
    bytes: await (await fetch(tideFile)).arrayBuffer(),
    mimeType: "font/woff2",
  }));

const photo = (order: string, more: Props = {}) => ({
  order,
  kind: "image",
  asset: "photo",
  fit: "cover",
  ...more,
});
/** The image that the drawings name. */
const keepPhoto = async () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 48, height: 32 });
  const context = canvas.getContext("2d")!;
  for (const [index, color] of ["#d04030", "#30a060", "#3050c0", "#e0c040"].entries()) {
    context.fillStyle = color;
    context.fillRect((index % 2) * 24, index < 2 ? 0 : 16, 24, 16);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  keepImage("photo", new Uint8Array(await blob!.arrayBuffer()));
};
const DRAWINGS: Record<string, ReadonlyArray<DesignElement>> = {
  fonts: [
    board("fonts", at(20, 20, 300, 260)),
    ...DESIGN_FONTS.map(({ name, heaviest }, index) =>
      element(`f${index}`, "text", "fonts", {
        ...at(16, 10 + index * 30, 270, 26),
        ...words("Fête du vent, dès 10 h", {
          fontFamily: name,
          fontSize: 20,
          // One of them has no bold, so the browser makes it.
          fontWeight: index % 2 === 0 ? 400 : Math.max(700, heaviest),
        }),
      }),
    ),
  ],
  combinations: [
    board("combinations"),
    element("a", "combination", "combinations", {
      ...at(20, 20, 120, 120),
      operation: "subtract",
      rotation: 20,
      fills: { base: gradient("linear", { x: 0, y: 0 }, { x: 1, y: 1 }, ["#ff8800", "#5522cc"]) },
      strokes: stroke("#112233", 3),
    }),
    element("sun", "ellipse", "a", { ...at(0, 0, 120, 120), fills: fill("#00ff00") }),
    element("wave", "rectangle", "a", { ...at(-10, 60, 90, 30), rotation: 12, radius: round(8) }),
    // One inside another, with a hole.
    element("bb", "combination", "combinations", {
      operation: "exclude",
      fills: fill("#1c7a5a"),
      effects: { base: shadow("a0", 4, 6, 8, "#00000060") },
    }),
    element("star", "star", "bb", at(170, 40, 110, 110)),
    element("in", "combination", "bb", { operation: "unite" }),
    element("one", "ellipse", "in", at(200, 70, 30, 40)),
    element("two", "ellipse", "in", at(215, 80, 35, 30)),
  ],
  masks: [
    board("masks"),
    // The one that says so cuts, though another shape is in front of it.
    element("a", "mask", "masks", { rotation: 15 }),
    element("star", "star", "a", { ...at(20, 20, 140, 140), rotation: 10, cuts: true }),
    element("wash", "rectangle", "a", {
      ...at(0, 0, 200, 200),
      fills: { base: gradient("linear", { x: 0, y: 0 }, { x: 1, y: 1 }, ["#ff8800", "#5522cc"]) },
    }),
    // One inside another.
    element("bb", "mask", "masks", { opacity: 0.8 }),
    element("back", "rectangle", "bb", { ...at(170, 30, 110, 110), fills: fill("#1c7a5a") }),
    element("inner", "mask", "bb", {}),
    element("two", "rectangle", "inner", { ...at(200, 60, 60, 60), fills: fill("#ffcc00") }),
    element("three", "ellipse", "inner", at(190, 70, 60, 60)),
    element("front", "ellipse", "bb", at(170, 30, 110, 110)),
  ],
  pencil: [
    board("pencil"),
    element("a", "path", "pencil", {
      ...at(30, 40, 200, 80),
      data: "M0,80C20,0 60,0 80,60L100,0L130,80C160,80 180,40 200,0",
      strokes: stroke("#c2410c", 14, { isRound: true }),
    }),
    element("dot", "path", "pencil", {
      ...at(250, 140, 0.01, 0),
      data: "M0,0L0.01,0",
      strokes: stroke("#1c2b4a", 20, { isRound: true }),
    }),
  ],
  // Lines of whole pixels: a file and a page round the others apart.
  lists: [
    board("lists", at(20, 20, 300, 260)),
    element("a", "text", "lists", {
      ...at(16, 12, 180, 100),
      ...words("Boots\nA coat for the wind that comes in from the sea\n\nWater", {
        list: "bullet",
        fontSize: 15,
      }),
    }),
    element("bb", "text", "lists", {
      ...at(16, 110, 260, 80),
      runs: {
        one: { order: "a0", text: "Leave\nWalk to the ", color: "#ff5a46" },
        two: { order: "a1", text: "point", fontSize: 25, fontWeight: 800 },
        three: { order: "a2", text: "\nCome back" },
      },
      fills: fill("#1c2b4a"),
      list: "number",
      letterSpacing: 0.05,
      fontFamily: "JetBrains Mono",
      fontSize: 15,
    }),
    element("ccc", "text", "lists", {
      ...at(16, 190, 260, 70),
      ...words("Two\ncolors", { list: "bullet", fontSize: 30, fontWeight: 800 }),
      fills: {
        base: gradient("linear", { x: 0, y: 0 }, { x: 0.5, y: 0 }, ["#0033ff", "#ff5a46"]),
      },
    }),
  ],
  arranged: [
    board("arranged", {
      ...at(20, 20, 300, 10),
      sizing: { vertical: "hug" },
      layout: {
        mode: "row",
        wrap: true,
        gap: 10,
        padding: { top: 16, right: 16, bottom: 16, left: 16 },
      },
    }),
    element("a", "rectangle", "arranged", { ...at(200, 90, 60, 60), fills: fill("#0b5c5c") }),
    element("bb", "text", "arranged", {
      ...at(0, 0, 40, 20),
      ...words("The path to the point is covered twice a day", {
        grow: "height",
        lineHeight: 1.25,
      }),
      sizing: { horizontal: "fill" },
    }),
    element("ccc", "star", "arranged", {
      ...at(5, 5, 70, 50),
      fills: fill("#ff5a46"),
      rotation: 20,
    }),
    element("dddd", "rectangle", "arranged", { ...at(0, 0, 220, 30), fills: fill("#ffb400") }),
  ],
  imported: [
    board("imported", at(20, 20, 300, 160)),
    element("a", "text", "imported", {
      ...at(16, 12, 260, 60),
      ...words("Tide at noon", { fontFamily: "Tide", fontFile: tideFont, fontSize: 32 }),
    }),
    element("bb", "text", "imported", {
      ...at(16, 80, 260, 60),
      runs: {
        one: { order: "a0", text: "Low ", fontSize: 24 },
        two: { order: "a1", text: "water", fontSize: 24, fontFamily: "Tide", fontFile: tideFont },
      },
    }),
  ],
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
  paths: [
    board("paths"),
    element("a", "path", "paths", {
      ...at(20, 20, 80, 80),
      rotation: 20,
      data: "M0,40C0,17.909 17.909,0 40,0C62.091,0 80,17.909 80,40C80,62.091 62.091,80 40,80C17.909,80 0,62.091 0,40ZM25,25L55,25L55,55L25,55Z",
      fillRule: "evenodd",
      fills: fill("#0b5c5c"),
      strokes: stroke("#ff5a46", 3),
    }),
    // As flat as a line, on its side and turned.
    element("bb", "path", "paths", {
      ...at(120, 40, 120, 0),
      data: "M0,0L120,0",
      strokes: stroke("#112233", 6),
    }),
    element("ccc", "path", "paths", {
      ...at(180, 60, 0, 100),
      rotation: 30,
      data: "M0,0L0,100",
      strokes: stroke("#7a5cff", 4),
    }),
    // Its curves leave the box it was given.
    element("dddd", "path", "paths", {
      ...at(30, 130, 40, 20),
      data: "M0,20C20,-20 40,60 80,20",
      strokes: stroke("#112233", 4),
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
  // One for each setting of a text that is not in the drawing above.
  letters: [
    board("letters", { fills: fill("#ffffff") }),
    element("a", "text", "letters", {
      ...at(10, 10, 280, 40),
      ...words("Underlined and tight", {
        fontSize: 26,
        fontWeight: 900,
        letterSpacing: -0.04,
        decoration: "underline",
        align: "center",
      }),
    }),
    element("bb", "text", "letters", {
      ...at(10, 55, 130, 70),
      ...words("every word of these three lines", {
        fontSize: 16,
        fontWeight: 100,
        lineHeight: 0.9,
        transform: "capitalize",
        decoration: "line-through",
        align: "end",
      }),
    }),
    element("ccc", "text", "letters", {
      ...at(160, 55, 0, 0),
      ...words("NOT SO LOUD", { fontSize: 18, transform: "lowercase", grow: "width" }),
    }),
    element("dddd", "text", "letters", {
      ...at(160, 90, 120, 0),
      ...words("Underlined on more than one line, and as high as it needs", {
        fontSize: 13,
        lineHeight: 1.7,
        letterSpacing: 0.05,
        decoration: "underline",
        fills: fill("#0b5c5c"),
        grow: "height",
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
  gradients: [
    board("gradients", {
      fills: { one: gradient("linear", { x: 0, y: 0 }, { x: 1, y: 1 }, ["#e8f1ef", "#ffd9a0"]) },
    }),
    element("a", "rectangle", "gradients", {
      ...at(20, 20, 120, 60),
      corners: round(14),
      fills: {
        one: gradient("linear", { x: 0.2, y: 0 }, { x: 0.9, y: 1 }, ["#ff0000", "#00ff0000"]),
        two: {
          ...gradient("radial", { x: 0.3, y: 0.5 }, { x: 0.6, y: 0.5 }, ["#0033ff", "#ffffff00"]),
          order: "a1",
          opacity: 0.7,
        },
      },
    }),
    element("bb", "ellipse", "gradients", {
      ...at(170, 20, 90, 60),
      fills: {
        one: {
          ...gradient("radial", { x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, [
            "#ff0000",
            "#00ff00",
            "#0000ff",
          ]),
          opacity: 0.8,
        },
      },
    }),
    element("ccc", "star", "gradients", {
      ...at(20, 95, 90, 90),
      fills: {
        ...fill("#ffb400"),
        two: {
          ...gradient("linear", { x: 0, y: 0.5 }, { x: 1, y: 0.5 }, ["#7a5cff", "#7a5cff00"]),
          order: "a1",
        },
      },
      strokes: stroke("#112233", 3),
    }),
    element("dddd", "text", "gradients", {
      ...at(130, 100, 150, 60),
      ...words("Letters of two colors", { fontSize: 26, fontWeight: 800 }),
      fills: {
        one: gradient("linear", { x: 0, y: 0 }, { x: 1, y: 0 }, ["#ff0000", "#0033ff"]),
      },
    }),
  ],
  strokes: [
    board("strokes", { strokes: stroke("#112233", 6, { align: "inside" }), corners: round(20) }),
    element("a", "rectangle", "strokes", {
      ...at(40, 30, 90, 50),
      fills: fill("#ffffff"),
      corners: round(12),
      strokes: {
        one: { order: "a0", color: "#ff5a46", width: 16, align: "outside" },
        two: { order: "a1", color: "#0b5c5c", width: 8, align: "outside" },
        six: { order: "a2", color: "#ffb400", width: 4, align: "inside", opacity: 0.6 },
      },
    }),
    element("bb", "ellipse", "strokes", {
      ...at(180, 30, 90, 60),
      strokes: stroke("#112233", 6, { style: "dotted", align: "outside" }),
    }),
    element("ccc", "line", "strokes", {
      ...at(40, 130, 200, 0),
      strokes: stroke("#112233", 8, { style: "dotted" }),
    }),
  ],
  shadows: [
    // Past the edge of the board, which cuts nothing here: the file is larger than it.
    board("shadows", {
      ...at(60, 60, 240, 160),
      overflow: true,
      effects: { cast: shadow("a0", 6, 12, 30, "#00000080", { spread: 4 }) },
    }),
    element("a", "rectangle", "shadows", {
      ...at(20, 20, 80, 50),
      // Seen through: a box has no shadow under itself.
      fills: fill("#ffffff80"),
      corners: round(10),
      effects: {
        one: shadow("a0", 10, 10, 0, "#ff5a46"),
        two: shadow("a1", 0, 0, 12, "#0033ff", { kind: "inner-shadow", spread: 3 }),
      },
    }),
    element("bb", "star", "shadows", {
      ...at(130, 10, 80, 80),
      fills: fill("#ffb400"),
      effects: {
        one: shadow("a0", 14, 14, 6, "#0033ff80"),
        two: shadow("a1", -8, 8, 0, "#ff5a46"),
        six: shadow("a2", 0, 0, 10, "#112233"),
      },
    }),
    element("ccc", "text", "shadows", {
      ...at(20, 100, 200, 30),
      ...words("Cast by letters", {
        fontSize: 22,
        effects: { one: shadow("a0", 3, 4, 4, "#ff000080") },
      }),
    }),
  ],
  // Its own box is elsewhere, and it is as large as what shows: strokes and shadows past the edges.
  cluster: [
    element("cluster", "group", "page", {
      ...at(40, 40, 60, 40),
      effects: { one: shadow("a0", -16, 12, 8, "#0033ff80") },
    }),
    element("a", "rectangle", "cluster", {
      ...at(60, 50, 90, 60),
      fills: fill("#ffffff"),
      strokes: stroke("#0b5c5c", 12, { align: "outside" }),
      effects: { one: shadow("a0", 24, 0, 6, "#ff5a46") },
    }),
    element("bb", "ellipse", "cluster", {
      ...at(180, 90, 60, 60),
      fills: fill("#ffb400"),
      effects: { one: shadow("a0", 0, 20, 10, "#00000080") },
    }),
    element("ccc", "group", "cluster", {
      ...at(0, 0, 50, 50),
      effects: { one: shadow("a0", 4, 4, 0, "#ff0000") },
    }),
    element("dddd", "rectangle", "ccc", {
      ...at(0, 0, 50, 50),
      fills: fill("#ff0000"),
      hidden: true,
    }),
  ],
  // Lines go where the boxes are, whatever place they have of their own.
  notes: [
    board("notes"),
    element("a", "text", "notes", {
      ...at(14, 14, 110, 104),
      ...words("Ask the baker first", { fontSize: 14, lineHeight: 1.4, grow: "height" }),
      note: "#f6d978",
    }),
    element("bb", "rectangle", "notes", {
      ...at(190, 30, 80, 50),
      fills: fill("#ffffff"),
      strokes: stroke("#112233", 2),
    }),
    element("ccc", "ellipse", "notes", { ...at(180, 130, 90, 50), fills: fill("#ffb400") }),
    element("dddd", "line", "notes", {
      from: "a",
      to: "bb",
      end: "arrow",
      strokes: stroke("#112233", 2),
    }),
    element("eeeee", "line", "notes", {
      from: "a",
      to: "ccc",
      start: "arrow",
      end: "arrow",
      curved: true,
      strokes: stroke("#0b5c5c", 3),
    }),
    element("ffffff", "line", "notes", {
      from: "bb",
      to: "ccc",
      strokes: stroke("#ff5a46", 2, { style: "dashed" }),
    }),
  ],
  layers: [
    board("layers", { corners: round(24) }),
    element("a", "rectangle", "layers", {
      ...at(-20, 20, 140, 70),
      fills: fill("#ffb400"),
      blend: "multiply",
    }),
    element("bb", "ellipse", "layers", {
      ...at(60, 40, 100, 100),
      fills: fill("#7a5cff"),
      blend: "multiply",
      opacity: 0.8,
    }),
    element("ccc", "group", "layers", {
      ...at(170, 40, 100, 100),
      effects: {
        blur: { order: "a0", kind: "blur", radius: 3 },
        one: shadow("a1", 8, 8, 0, "#00000060"),
      },
    }),
    element("dddd", "rectangle", "ccc", { ...at(0, 0, 60, 60), fills: fill("#ff5a46") }),
    element("eeeee", "rectangle", "ccc", {
      ...at(30, 30, 60, 60),
      fills: fill("#0b5c5c"),
      blend: "screen",
    }),
  ],
  images: [
    board("images", { overflow: true }),
    element("a", "image", "images", {
      ...at(10, 10, 80, 80),
      asset: "photo",
      corners: { topLeft: 30, topRight: 0, bottomRight: 12, bottomLeft: 0 },
      strokes: stroke("#112233", 6),
      adjust: { brightness: 0.2, contrast: -0.4, saturation: -0.5 },
    }),
    element("bb", "image", "images", {
      ...at(110, 10, 70, 80),
      asset: "photo",
      fit: "contain",
      crop: { x: 0.25, y: 0.1, width: 0.5, height: 0.6 },
      adjust: { saturation: 0.6 },
    }),
    element("ccc", "image", "images", {
      ...at(200, 20, 80, 50),
      asset: "photo",
      fit: "stretch",
      crop: { x: 0, y: 0.5, width: 0.5, height: 0.5 },
      rotation: 20,
      opacity: 0.7,
      effects: { one: shadow("a0", 6, 6, 0, "#00000060") },
    }),
    element("dddd", "image", "images", {
      ...at(20, 120, 100, 40),
      asset: "photo",
      crop: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 },
      strokes: stroke("#ffb400", 4, { style: "dashed", align: "outside" }),
    }),
  ],
  imageFills: [
    board("imageFills", {
      corners: round(20),
      fills: { ...fill("#0b5c5c"), over: photo("a1", { opacity: 0.4 }) },
    }),
    element("a", "rectangle", "imageFills", {
      ...at(20, 20, 90, 70),
      fills: { photo: photo("a0", { fit: "tile" }) },
      corners: round(12),
      strokes: stroke("#112233", 6),
      effects: {
        inside: { ...shadow("a0", 0, 6, 0, "#000000a0"), kind: "inner-shadow" },
        out: shadow("a1", 6, 6, 0, "#00000060"),
      },
    }),
    element("bb", "ellipse", "imageFills", {
      ...at(130, 20, 60, 80),
      fills: { photo: photo("a0"), tint: { ...fill("#ff000040").base, order: "a1" } },
    }),
    element("ccc", "star", "imageFills", {
      ...at(200, 20, 90, 90),
      fills: { ...fill("#ffb400"), photo: photo("a1", { fit: "contain", opacity: 0.8 }) },
      strokes: stroke("#112233", 2),
    }),
    element("dddd", "polygon", "imageFills", {
      ...at(40, 110, 80, 80),
      fills: { photo: photo("a0", { fit: "tile" }) },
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
/** Which an SVG cannot say: only its image has it. */
const IMAGE_ONLY: Record<string, ReadonlyArray<DesignElement>> = {
  blurBehind: [
    board("blurBehind"),
    element("a", "rectangle", "blurBehind", { ...at(40, 20, 60, 160), fills: fill("#ff5a46") }),
    element("bb", "rectangle", "blurBehind", {
      ...at(20, 60, 160, 80),
      fills: fill("#ffffff40"),
      corners: round(20),
      effects: { behind: { order: "a0", kind: "background-blur", radius: 6 } },
    }),
    element("ccc", "star", "blurBehind", {
      ...at(60, 100, 90, 90),
      fills: fill("#0b5c5c40"),
      effects: { behind: { order: "a0", kind: "background-blur", radius: 6 } },
    }),
  ],
};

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
    for (const { 0: text, index } of node.data.matchAll(/[^\s\u200b]+/g)) {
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

/** The file as another reader than this browser's own shows it, with what can be copied from it. */
async function readPdf(file: Blob, scale: number) {
  const task = openPdf(await file.arrayBuffer());
  const read = await task.promise;
  const sheet = await read.getPage(1);
  const viewport = sheet.getViewport({ scale });
  const { width, height } = viewport;
  const [, , right, top] = viewport.viewBox;
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  await sheet.render({ canvas, viewport }).promise;
  const { items } = await sheet.getTextContent();
  const { info } = await read.getMetadata();
  const made = {
    data: canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data,
    text: items.map((item) => ("str" in item ? item.str : "")).join(" "),
    title: "Title" in info ? info.Title : undefined,
    size: { width: right!, height: top! },
  };
  await task.destroy();
  return made;
}
const pdfOf = async (drawing: Awaited<ReturnType<typeof drawingOf>>, paper: ExportPaper = "own") =>
  (await drawingPdf(drawing, sheetOf(drawing.size, paper))).file;

const drawingOf = async (drawn: ReadonlyArray<DesignElement>, id: string) => {
  await keepPhoto();
  const { tree } = treeOf(drawn);
  const node = tree.nodes.get(id)!;
  return exportDrawing(node, aloneBox(tree, node));
};

/** Code on a page that has nothing but the fonts it names. */
function pictureOf(
  shown: HTMLElement,
  { node, area, fontRules }: Awaited<ReturnType<typeof drawingOf>>,
) {
  const { width, height } = area;
  // One that is upright starts at its own corner, and any other at that of all it shows.
  const { x, y } = node.element.type === "frame" && node.box.rotation === 0 ? area : { x: 0, y: 0 };
  const page = document.createElement("div");
  page.style.cssText = `position:relative;width:${width}px;height:${height}px;overflow:hidden`;
  const place = document.createElement("div");
  place.style.cssText = `position:absolute;left:${-x}px;top:${-y}px;width:${width}px`;
  const fonts = document.createElement("style");
  // An imported font has its own name in the code.
  fonts.textContent = fontRules.replace(/"design-font-[0-9a-f]+"/g, '"Tide"');
  place.append(shown);
  page.append(fonts, place);
  return svgAddress(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="${width}" height="${height}">${new XMLSerializer().serializeToString(page)}</foreignObject></svg>`,
  );
}

const ALL_DRAWINGS = { ...DRAWINGS, ...IMAGE_ONLY };
it.each(Object.keys(ALL_DRAWINGS))("exports %s as the canvas shows them", async (name) => {
  await Promise.all(
    DESIGN_FONTS.map(({ face }) => document.fonts.load(`16px "${face}"`, "abcê•1")),
  );
  await readTide();
  await page.viewport(1000, 800);
  const { elements, tree } = treeOf(ALL_DRAWINGS[name]!);
  const drawing = await drawingOf(ALL_DRAWINGS[name]!, name);
  const { area, size } = drawing;
  const camera = designCamera(`export-${name}`);
  camera.set({ x: PAGE.width / 2, y: PAGE.height / 2, zoom: 2 }, { saved: false });
  const paper = { width: PAGE.width * 2, height: PAGE.height * 2 };
  await using screen = await render(
    <div data-testid="paper" style={{ position: "relative", background: "#ffffff", ...paper }}>
      {/* What the canvas adds around a frame, which is not part of the drawing. And letters without
          the colored edges that some machines give those on an opaque ground: an image has none. */}
      <style>
        {`[data-design-label]{visibility:hidden}.shadow-md:not([style*="box-shadow"]){box-shadow:none}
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
    // The page draws the markers of a list itself, and an SVG writes them.
    const written = wordsOfFile(file).filter(({ text }) => !/^(•|\d+\.)$/.test(text));
    expectSameWords(written, words);
  }
  const pixelSize = { width: size.width * 2, height: size.height * 2 };
  const shown = await pixels(`data:image/png;base64,${shot}`, pixelSize, {
    x: (from.x + area.x) * 2,
    y: (from.y + area.y) * 2,
  });
  const png = await paintPng(drawingPage(drawing), size, 2, "#ffffff");
  using address = blobAddress(png);
  expect(offShare(shown, await pixels(address.url, pixelSize))).toBeLessThan(0.0005);
  expect(drawing.shown.hasBlurBehind).toBe(name in IMAGE_ONLY);
  const code = codeTree(drawing);
  const written = { html: htmlCode(code, name), react: reactCode(code, name) };
  for (const shownCode of [ofHtml(written.html), await ofReact(written.react)]) {
    const page = await pixels(pictureOf(shownCode, drawing), pixelSize);
    expect(offShare(shown, page)).toBeLessThan(0.002);
  }
  if (name in IMAGE_ONLY) return;
  // Other shapes than CSS boxes, so a smoothed edge may be a little beside.
  const svg = await pixels(svgAddress(drawingSvg(drawing)), pixelSize);
  // And a line under or through a text has its exact thickness, where a page has whole pixels.
  const most = name === "letters" ? 0.02 : 0.005;
  expect(offShare(shown, svg)).toBeLessThan(most);
  // Two pixels a unit, as in the shot: a point of a PDF is more than a unit.
  const pdf = await readPdf(await pdfOf(drawing), (2 * 96) / 72);
  expect(offShare(shown, pdf.data)).toBeLessThan(most);
  const inPdf = pdf.text.toLowerCase().replace(/\s+/g, "");
  if (name !== "layers") for (const { text } of words) expect(inPdf).toContain(text);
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

const TAGS =
  "svg title style g path text clipPath linearGradient stop filter feColorMatrix feOffset feGaussianBlur feMerge feMergeNode".split(
    " ",
  );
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
          fills: {
            [MARKUP]: gradient("linear", { x: 0, y: 0 }, { x: 1, y: 0 }, ["#ffb400", "#0b5c5c"]),
          },
          effects: { [MARKUP]: shadow("a0", 2, 2, 4, "#00000080") },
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
      // Only what the file itself holds, by a name that says nothing.
      if (/^(clip-path|fill|filter)$/.test(name) && value.includes("url"))
        expect(value).toMatch(/^url\(#(clip|gradient|filter)-1\)$/);
    }
  }
  expect(file.querySelector("title")!.textContent).toBe(MARKUP);
  const written = [...file.querySelectorAll("text")].map(({ textContent }) => textContent);
  expect(written.join("").replaceAll(" ", "")).toBe(MARKUP.replaceAll(" ", ""));
  const addresses = file.querySelector("style")!.textContent.match(/url\((?!data:font)/g);
  expect(addresses).toBeNull();
});

it("makes a PDF of the paper that is asked for, with letters that can be copied and no picture of them", async () => {
  const drawn = [
    board("root", { name: "Poster (1) é", ...at(0, 0, 400, 200) }),
    element("a", "text", "root", {
      ...at(20, 20, 300, 60),
      ...words("AVATAR ) Tj (office", { fontSize: 24 }),
    }),
  ];
  const file = await readPdf(await pdfOf(await drawingOf(drawn, "root"), "a4"), 1);
  // On its side, as the drawing is.
  expect(file.size.width).toBeCloseTo(841.89, 1);
  expect(file.size.height).toBeCloseTo(595.28, 1);
  expect(file).toMatchObject({ title: "Poster (1) é", text: "AVATAR ) Tj (office" });
  // The paper above the drawing, then the drawing.
  const at4 = (y: number) =>
    Array.from(file.data.slice((y * 841 + 400) * 4, (y * 841 + 400) * 4 + 3));
  expect([at4(20), at4(400)]).toEqual([
    [255, 255, 255],
    [232, 241, 239],
  ]);
});

it("puts a text that no font of the app can write into a PDF as a picture", async () => {
  const drawing = await drawingOf(
    [
      board("root"),
      element("a", "text", "root", {
        ...at(20, 20, 200, 60),
        ...words("潮 tide", { fontSize: 40 }),
      }),
    ],
    "root",
  );
  const { file, hasTextPictures } = await drawingPdf(drawing, sheetOf(drawing.size, "own"));
  expect(hasTextPictures).toBe(true);
  const { data, text } = await readPdf(file, 96 / 72);
  expect(text).toBe("");
  let dark = 0;
  for (let index = 0; index < data.length; index += 4) if (data[index]! < 100) dark++;
  expect(dark).toBeGreaterThan(200);
});

/** Imports a font under `name`, and draws `said` with it. */
async function writtenWith(name: string, address: string, said: string) {
  const asset = [...name].map((letter) => letter.charCodeAt(0).toString(16)).join("");
  const fontFile = { asset: asset.padEnd(64, "0"), lightest: 400, heaviest: 400 };
  const font = importedFont(name, fontFile);
  const bytes = await (await fetch(address)).arrayBuffer();
  await readImportedFont(font, async () => ({ bytes, mimeType: "font/ttf" }));
  const props = words(said, { fontFamily: name, fontFile, fontSize: 32 });
  const text = element("a", "text", "root", { ...at(20, 20, 260, 60), ...props });
  const drawing = await drawingOf([board("root"), text], "root");
  expect(drawing.fonts).toMatchObject({ missing: [], strays: "" });
  const { width, height } = drawing.size;
  const pixelSize = { width: width * 2, height: height * 2 };
  const svg = await pixels(svgAddress(drawingSvg(drawing)), pixelSize);
  const readBack = async () => {
    const { file, hasTextPictures } = await drawingPdf(drawing, sheetOf(drawing.size, "own"));
    const { data, text } = await readPdf(file, (2 * 96) / 72);
    return { text, hasTextPictures, off: offShare(svg, data) };
  };
  return { bytes, readBack };
}
it.each([
  ["TTF", ttfFile, "Low tide, 15:40"],
  ["OTF", cffFile, "____"],
  ["WOFF", woffFile, "Low tide, 15:40"],
  ["WOFF2", woff2File, "Low tide, 15:40"],
])("writes with an imported %s into a PDF", async (kind, address, said) => {
  const { off, ...written } = await (await writtenWith(kind, address, said)).readBack();
  expect(written).toEqual({ text: said, hasTextPictures: false });
  expect(off).toBeLessThan(0.005);
});

it("puts a text whose font only the browser can read into a PDF as a picture", async () => {
  const { bytes, readBack } = await writtenWith("Odd", ttfFile, "Low tide");
  // The browser and the drawing have it already.
  new Uint8Array(bytes).fill(255, 12);
  const { off, ...written } = await readBack();
  expect(written).toEqual({ text: "", hasTextPictures: true });
  expect(off).toBeLessThan(0.005);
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

it("makes room for a shadow past the edge, and cuts none", async () => {
  const cast = { cast: shadow("a0", 0, 10, 20, "#00000080") };
  const one = (type: string) =>
    element("a", type, "page", { ...at(0, 0, 100, 100), fills: fill("#ffb400"), effects: cast });
  // Three deviations of the blur, which is two of them.
  const area = { x: -30, y: -20, width: 160, height: 160 };
  expect((await drawingOf([one("rectangle")], "a")).area).toEqual(area);
  expect((await drawingOf([one("star")], "a")).area.y).toBe(-20);
});

it("keeps what only its shadow shows of, and nothing farther than that", async () => {
  const beside = (id: string, y: number) =>
    say(id, "root", id, {
      x: 10,
      y,
      effects: { cast: shadow("a0", 0, -40, 4, "#ff0000") },
    });
  const drawing = await drawingOf(
    [board("root", at(0, 0, 200, 100)), beside("near", 110), beside("distant", 170)],
    "root",
  );
  const written = wordsOfFile(drawingSvg(drawing)).map(({ text }) => text);
  expect(written).toEqual(["near"]);
  // The file holds the letters, which the drawing does not show.
  expect(drawing.shown.isTextCut).toBe(true);
});

it("keeps a text that a clear fill or a clear color is in front of", async () => {
  const clear = { order: "a1", kind: "solid", color: "#ffffff00" };
  const two = gradient("linear", { x: 0, y: 0 }, { x: 1, y: 0 }, ["#ff0000", "#0033ff"]);
  const colored = (text: string) => ({ runs: { base: { order: "a0", text, color: "#ff000000" } } });
  const svg = drawingSvg(
    await drawingOf(
      [
        board("root"),
        say("a", "root", "Under", { fills: { ...fill("#1c2b4a"), clear } }),
        say("bb", "root", "", { y: 30, fills: { two }, ...colored("Gradient") }),
        say("ccc", "root", "", { y: 60, ...colored("Gone") }),
      ],
      "root",
    ),
  );
  expect(wordsOfFile(svg).map(({ text }) => text)).toEqual(["under", "gradient"]);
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

it("holds an imported font, under the name that other apps know it by", async () => {
  await readTide();
  const said = { fontFamily: 'Ti"de', fontFile: tideFont };
  const text = element("a", "text", "page", { ...at(0, 0, 200, 40), ...words("Tide é 潮", said) });
  const { fonts, fontRules } = await drawingOf([text], "a");
  expect(fontRules).toMatch(
    /font-family:"design-font-c{64}";font-weight:400 400;src:url\(data:font/,
  );
  // What neither it nor Inter has.
  expect(fonts).toMatchObject({ missing: [], strays: "潮" });
  expect(drawingSvg(await drawingOf([text], "a"))).toMatch(/design-font-c{64}[^,]*, [^,]*Tide/);
});

it("makes no file with another font than the drawing's, unless that one is gone", async () => {
  const fontFile = { ...tideFont, asset: "d".repeat(64) };
  const props = { ...at(0, 0, 200, 40), ...words("Tide", { fontFamily: "Shore", fontFile }) };
  const text = element("a", "text", "page", props);
  await expect(drawingOf([text], "a")).rejects.toThrow();
  await readImportedFont(importedFont("Shore", fontFile), async () => null);
  expect((await drawingOf([text], "a")).fonts.missing).toEqual(["Shore"]);
});

it("puts no line under the marker of a list, as the page does not", async () => {
  const list = words("Boots", { list: "bullet", decoration: "underline" });
  const drawing = await drawingOf(
    [element("a", "text", "page", { ...at(0, 0, 90, 20), ...list })],
    "a",
  );
  const file = new DOMParser().parseFromString(drawingSvg(drawing), "image/svg+xml");
  const lines = [...file.querySelectorAll("text")].map((each) => [
    each.textContent,
    each.getAttribute("text-decoration"),
  ]);
  expect(lines).toEqual([
    ["•", null],
    ["Boots", "underline"],
  ]);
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
    missing: ["No Such Font"],
    strays: "潮",
  });
});

it("holds an image once in an SVG however often it is seen, and no address in either file", async () => {
  const drawing = await drawingOf(DRAWINGS.imageFills!, "imageFills");
  const svg = drawingSvg(drawing);
  expect(svg.match(/data:image\/png;base64,/g)).toHaveLength(1);
  expect(`${svg}${drawingPage(drawing)}`).not.toContain("blob:");
});

it("puts a photo in a PDF as the file it is, unless its colors are its own or adjusted", async () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 48 });
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#d04030";
  context.fillRect(0, 0, 64, 48);
  context.fillStyle = "#3050c0";
  context.fillRect(0, 24, 64, 24);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg"));
  const plain = new Uint8Array(await blob!.arrayBuffer());
  const profile = new TextEncoder().encode("ICC_PROFILE\0\x01\x01none");
  const own = [0xff, 0xe2, 0, profile.length + 2, ...profile];
  const profiled = Uint8Array.from([...plain.subarray(0, 2), ...own, ...plain.subarray(2)]);
  keepImage("shot", plain);
  keepImage("profiled", profiled);
  const image = (id: string, asset: string, more: Props = {}) =>
    element(id, "image", "photos", { ...at(id.length * 70 - 60, 20, 64, 48), asset, ...more });
  const readAll = async (...shown: ReadonlyArray<DesignElement>) => {
    const drawing = await drawingOf([board("photos"), ...shown], "photos");
    const pdf = await pdfOf(drawing);
    const { width, height } = drawing.size;
    const svg = await pixels(svgAddress(drawingSvg(drawing)), {
      width: width * 2,
      height: height * 2,
    });
    expect(offShare(svg, (await readPdf(pdf, (2 * 96) / 72)).data)).toBeLessThan(0.01);
    const text = new TextDecoder("latin1").decode(await pdf.arrayBuffer());
    return {
      photos: text.match(/\/DCTDecode/g)?.length ?? 0,
      isAsItWas: text.includes(new TextDecoder("latin1").decode(plain)),
    };
  };
  expect(await readAll(image("a", "shot"), image("bb", "shot"))).toEqual({
    photos: 1,
    isAsItWas: true,
  });
  const bright = { adjust: { brightness: 0.3 } };
  expect(await readAll(image("a", "shot", bright), image("bb", "shot", bright))).toEqual({
    photos: 1,
    isAsItWas: false,
  });
  expect(await readAll(image("a", "profiled"))).toEqual({ photos: 1, isAsItWas: false });
});

it("makes no file of a drawing whose image cannot be had", async () => {
  const lost = [element("a", "image", "page", { ...at(0, 0, 40, 40), asset: "lost" })];
  await expect(drawingOf(lost, "a")).rejects.toThrow("could not be loaded");
});
