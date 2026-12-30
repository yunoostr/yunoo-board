/**
 * One element as a drawing of its own, for a file. `DesignShape` draws it, as it does on the canvas,
 * in a corner of the page that nobody sees and only for as long as it is measured.
 */
import { isDesignGroup } from "@yunoo/shared/designElement";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { asDrawn } from "../combine/combinedNode";
import { type DesignBox, PAGE_SPACE } from "../designGeometry";
import { DesignShape } from "../DesignShape";
import { type DesignNode, type DesignTree, placeOf } from "../designTree";
import { boundsOf, type DesignRect, type DesignSize } from "../designView";
import { imagesOf, whenLoaded } from "../images/imageFiles";
import { type ExportedImage, imageData, uprightData } from "../images/imageSvg";
import { inkOf, type Measured, type ShownParts, shownParts } from "./drawingInk";
import { importedFontsSettled } from "../fonts/importedFonts";
import { exportFonts, fontSheet } from "./exportFonts";
import { type TextLayout, textLayout } from "./textLayout";

export interface ExportDrawing extends Measured {
  /** Placed as it is on the page, turns of what holds it included. */
  readonly node: DesignNode;
  /** What the file shows, in the space of `node`'s holder. On whole units. */
  readonly area: DesignRect;
  /** What of it can be seen. */
  readonly shown: ShownParts;
  /** The element as HTML, from the canvas's own component. */
  readonly html: string;
}

const holdsNothingSeen = ({ element, children }: DesignNode): boolean =>
  isDesignGroup(element.type) &&
  children.every((child) => child.element.props.hidden === true || holdsNothingSeen(child));

const imagesIn = ({ element, children }: DesignNode): ReadonlyArray<string> =>
  element.props.hidden === true ? [] : [...imagesOf(element), ...children.flatMap(imagesIn)];

/** Hidden itself, in something hidden, or a group of what is: the canvas does not show it. */
export function isHidden(tree: DesignTree, node: DesignNode): boolean {
  const { element } = node;
  if (element.props.hidden === true || holdsNothingSeen(node)) return true;
  const holder = element.parentId === null ? undefined : tree.nodes.get(element.parentId);
  return holder !== undefined && isHidden(tree, holder);
}

// A lone half of a character included. An XML file with one of these does not open. A line of a text
// ends with \n alone: XML would read \r as one more.
const NOT_IN_XML = /[^\t\n\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;
export const xmlText = (text: string) => text.replace(NOT_IN_XML, "");

/** What a sum of turns leaves of a whole number. */
const HAIR = 1e-3;
const wholeAround = (rects: ReadonlyArray<DesignRect>): DesignRect => {
  const { x, y, width, height } = boundsOf(rects)!;
  const [left, top] = [Math.floor(x + HAIR), Math.floor(y + HAIR)];
  return {
    x: left,
    y: top,
    width: Math.max(1, Math.ceil(x + width - HAIR) - left),
    height: Math.max(1, Math.ceil(y + height - HAIR) - top),
  };
};

/**
 * Where the element goes when it is drawn alone, with the turn it has on the page. An upright one
 * starts on a whole unit, so its edges are sharp. A turned one keeps its place between two units, so
 * its slanted edges are those of the canvas.
 */
export function aloneBox(tree: DesignTree, node: DesignNode): DesignBox {
  const { angle, middle, width, height } = placeOf(tree, asDrawn(node));
  const rotation = angle % 360;
  return rotation === 0
    ? { x: 0, y: 0, width, height, rotation }
    : {
        x: middle.x - Math.floor(middle.x) - width / 2,
        y: middle.y - Math.floor(middle.y) - height / 2,
        width,
        height,
        rotation,
      };
}

/** Settings of a text that its own do not cover: the canvas takes them from the page. */
const PAGE_TEXT = [
  "direction",
  "font-feature-settings",
  "font-kerning",
  "font-optical-sizing",
  "font-synthesis",
  "font-variant",
  "font-variation-settings",
  "hyphens",
  "line-break",
  "tab-size",
  "word-break",
  "word-spacing",
  "-webkit-font-smoothing",
];
/** The app's rules that `DesignShape` counts on. */
const RULES = [
  "*{box-sizing:border-box;margin:0;padding:0;border:0 solid}",
  "svg{display:block}",
  ".absolute{position:absolute}",
  ".inset-0{inset:0}",
  ".top-0{top:0}",
  ".left-0{left:0}",
  ".grid{display:grid}",
  ".h-full{height:100%}",
  ".size-full{width:100%;height:100%}",
  ".size-0{width:0;height:0}",
  ".overflow-visible{overflow:visible}",
].join("");

function drawn(node: DesignNode): ExportDrawing {
  const host = document.createElement("div");
  // In the file, where it is the page's outermost element.
  const page = document.createElement("div");
  host.ariaHidden = "true";
  Object.assign(host.style, {
    position: "fixed",
    insetInlineStart: "0",
    top: "0",
    width: "0",
    height: "0",
    visibility: "hidden",
    pointerEvents: "none",
    contain: "layout style",
  });
  host.append(page);
  document.body.append(host);
  const root = createRoot(page);
  try {
    flushSync(() => root.render(createElement(DesignShape, { node, writingId: null })));
    // Measured as if nothing was turned: a turned rectangle says little of what it holds.
    const straight = document.createElement("style");
    straight.textContent = "[data-design-export] *{transform:none!important}";
    host.dataset.designExport = "";
    host.append(straight);

    const texts = new Map<string, TextLayout>();
    const paths = new Map<string, DesignRect>();
    const ascents = new Map<string, number>();
    const elements = new Map(
      [...page.querySelectorAll("[data-design-element]")].map((each) => [
        each.getAttribute("data-design-element"),
        each,
      ]),
    );
    const letters = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    while (letters.nextNode()) {
      const text = letters.currentNode as Text;
      const kept = xmlText(text.data);
      if (kept !== text.data) text.data = kept;
    }
    const measure = (node: DesignNode) => {
      const { element, children } = node;
      const shape = elements.get(element.id);
      if (shape === undefined) return;
      if (element.type === "text") texts.set(element.id, textLayout(node, shape, ascents));
      if (element.type === "path") {
        const path = shape.querySelector("path");
        if (path !== null) {
          const { x, y, width, height } = path.getBBox();
          paths.set(element.id, { x, y, width, height });
        }
      }
      children.forEach(measure);
    };
    measure(node);

    const area = wholeAround(inkOf(node, PAGE_SPACE, { texts, paths }));
    const around = getComputedStyle(host);
    page.lang = document.documentElement.lang;
    page.style.cssText = PAGE_TEXT.flatMap((name) => {
      const value = around.getPropertyValue(name);
      return value === "" ? [] : [`${name}:${value}`];
    }).join(";");
    Object.assign(page.style, {
      position: "absolute",
      left: `${-area.x}px`,
      top: `${-area.y}px`,
    });
    const shown = shownParts(node, { texts, paths });
    return {
      node,
      area,
      texts,
      paths,
      shown,
      html: xmlText(new XMLSerializer().serializeToString(page)),
    };
  } finally {
    root.unmount();
    host.remove();
  }
}

export interface PreparedDrawing extends ExportDrawing {
  readonly size: DesignSize;
  readonly fonts: ReturnType<typeof exportFonts>;
  /** The images it shows, by name. */
  readonly images: ReadonlyMap<string, ExportedImage>;
  /** The style sheet with the fonts in it. */
  readonly fontRules: string;
}

/** `box` is from `aloneBox`. Fails when a font or an image cannot be read: the file would show
 * something else. */
export async function exportDrawing(
  selected: DesignNode,
  box: DesignBox,
): Promise<PreparedDrawing> {
  const node = { ...asDrawn(selected), box };
  await importedFontsSettled();
  const fonts = exportFonts(node);
  const files = await whenLoaded([...new Set(imagesIn(node))]);
  const images = new Map(
    await Promise.all(
      [...files].map(
        async ([asset, file]) =>
          [asset, { data: await uprightData(file), size: file.size }] as const,
      ),
    ),
  );
  // The lines break with the fonts that are there: those of a text never shown yet come in first.
  const [fontRules] = await Promise.all([
    fontSheet(fonts.files),
    ...fonts.used.map(({ family, letters }) =>
      document.fonts.load(`16px ${JSON.stringify(family)}`, letters),
    ),
  ]);
  const drawing = drawn(node);
  let { html } = drawing;
  // An address of this page is worth nothing in a file, nor in a picture that loads nothing.
  for (const file of files.values()) html = html.replaceAll(file.url, await imageData(file));
  return {
    ...drawing,
    html,
    images,
    // A text that does not show needs no word about its font.
    fonts: exportFonts(node, drawing.shown.ids),
    fontRules,
    size: drawing.area,
  };
}

/** The drawing as a picture of a web page, drawn by the browser that draws the canvas. */
export function drawingPage({ area, html, fontRules }: PreparedDrawing): string {
  const { width, height } = area;
  const style = `<style>${xmlEscaped(RULES + fontRules)}</style>`;
  // A browser puts outlines on whole pixels of the screen, which are finer than units on a sharp one.
  const fine = window.devicePixelRatio;
  const page = `<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${width}px;height:${height}px;overflow:hidden;zoom:${fine};transform:scale(${1 / fine});transform-origin:0 0">${style}${html}</div>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="${width}" height="${height}">${page}</foreignObject></svg>`;
}
const xmlEscaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * What is worked out from a drawing, once. With photos in it that takes long, and the panel shows many
 * drawings again each time one more is ready. It goes with the drawing, when the panel closes.
 */
export function oncePerDrawing<Made>(
  make: (drawing: PreparedDrawing) => Made,
): (drawing: PreparedDrawing) => Made {
  const known = new WeakMap<PreparedDrawing, { readonly made: Made }>();
  return (drawing) => {
    const kept = known.get(drawing) ?? { made: make(drawing) };
    known.set(drawing, kept);
    return kept.made;
  };
}
