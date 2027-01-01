/**
 * An element drawn in a corner of the page that nobody sees, for as long as it is measured. Nothing
 * here needs the app around it: the picture that a bot gets (`look/`) is measured with it too.
 */
import { isDesignGroup } from "@yunoo/shared/designElement";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { asDrawn } from "../combine/combinedNode";
import { type DesignBox, PAGE_SPACE } from "../designGeometry";
import { DesignShape } from "../DesignShape";
import { type DesignNode, type DesignTree, placeOf } from "../designTree";
import { boundsOf, type DesignRect } from "../designView";
import { inkOf, type Measured, type ShownParts, shownParts } from "./drawingInk";
import { type TextLayout, textLayout } from "./textLayout";

export interface MeasuredDrawing extends Measured {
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

export function measuredDrawing(node: DesignNode): MeasuredDrawing {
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
