/**
 * An element as the tags and styles of a web page, whatever language writes them. It starts from what
 * the canvas's own component drew, so nothing is drawn a second time here. What a frame lays out then
 * takes the rules of CSS in the place of the places they gave.
 */
import { isRoutedLine } from "@yunoo/shared/designArrows";
import { isDesignGroup } from "@yunoo/shared/designElement";
import { autoLayoutOf, designLayoutCss, designSizeCss } from "@yunoo/shared/designLayout";

import { PAGE_SPACE, placeIn, uprightAround } from "../../designGeometry";
import { runsOf } from "../../designText";
import type { DesignNode } from "../../designTree";
import type { DesignSize } from "../../designView";
import type { PreparedDrawing } from "../exportDrawing";
import { withKnownNames } from "../exportFonts";
import { codeColors } from "./codeColors";

type CodeStyle = ReadonlyMap<string, string>;
export interface CodeTag {
  readonly tag: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly style: CodeStyle;
  readonly held: ReadonlyArray<CodeTag | string>;
}

/** What each class of `DesignShape` does, since a page of someone else has none of them. */
const CLASSES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  absolute: { position: "absolute" },
  "inset-0": { inset: "0" },
  "top-0": { top: "0" },
  "left-0": { left: "0" },
  grid: { display: "grid" },
  "h-full": { height: "100%" },
  "size-full": { width: "100%", height: "100%" },
  "size-0": { width: "0", height: "0" },
  "overflow-visible": { overflow: "visible" },
  "pointer-events-none": { "pointer-events": "none" },
};
const TAGS = new Set(
  "div span svg path g defs clipPath pattern image linearGradient radialGradient stop filter feColorMatrix feGaussianBlur feOffset feMerge feMergeNode".split(
    " ",
  ),
);
const ATTRIBUTES = new Set(
  "id d fill opacity fill-rule clip-rule clip-path stroke-width stroke-dasharray stroke-linecap stroke-linejoin offset x y x1 y1 x2 y2 cx cy r width height gradientUnits patternUnits filterUnits color-interpolation-filters in result values stdDeviation dx dy href preserveAspectRatio".split(
    " ",
  ),
);
/** The only addresses there are: a part of the same drawing, and an image that is in the code. */
const PART_IN_STYLE = /url\("#((?:[^"\\]|\\.)*)"\)/g;
const PART = /^url\("?#(.*?)"?\)$/s;
const QUOTED = /"(?:[^"\\]|\\.)*"/g;
const IMAGE = /^data:image\/[a-z]+;base64,[A-Za-z0-9+/]*={0,2}$/;
/** What stands for an image in the tree, which would be read many times with megabytes in it. */
const KEPT = /url\((?:image:\d+|#art-[a-z0-9]+-\d+)\)/g;

/** What a page says of text unless it is told otherwise. */
const USUAL: Readonly<Record<string, string>> = {
  direction: "ltr",
  "font-feature-settings": "normal",
  "font-kerning": "auto",
  "font-optical-sizing": "auto",
  "font-synthesis": "weight style small-caps",
  "font-variant": "normal",
  "font-variation-settings": "normal",
  hyphens: "manual",
  "line-break": "auto",
  "tab-size": "8",
  "word-break": "normal",
  "word-spacing": "0px",
  "-webkit-font-smoothing": "auto",
};

/** What the box of a text or of a frame says that a page does by itself. */
const NOTHING_SAID: Readonly<Record<string, string>> = {
  "font-style": "normal",
  "letter-spacing": "normal",
  "text-transform": "none",
  "flex-direction": "row",
  "justify-content": "flex-start",
  gap: "0px",
  padding: "0px 0px 0px 0px",
};
const ONE_COLOR =
  /^linear-gradient\((#[0-9a-f]+|rgba\([^)]*\)|var\([^)]*\)|color-mix\(in srgb, var\([^)]*\) [\d.]+%, transparent\)), \1\)$/;
/** The same in fewer words, for who reads the code. */
const brief = (tag: CodeTag): CodeTag => {
  if (tag.tag !== "div") return tag;
  const said = [...tag.style].filter(([setting, value]) => NOTHING_SAID[setting] !== value);
  const style = said.map(([setting, value]): [string, string] => {
    if (setting === "background") return [setting, ONE_COLOR.exec(value)?.[1] ?? value];
    return [setting, setting === "padding" ? value.replace(/^(\S+) \1 \1 \1$/, "$1") : value];
  });
  return { ...tag, style: new Map(style) };
};

/** What a style says, one setting after the other. A quote holds what is in it together. */
function settingsIn(css: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [said] of css.matchAll(/(?:"(?:[^"\\]|\\.)*"|[^;"])+/g)) {
    const colon = said.indexOf(":");
    if (colon > 0) found.set(said.slice(0, colon).trim(), said.slice(colon + 1).trim());
  }
  return found;
}
const hex = (part: string) => Number(part).toString(16).padStart(2, "0");
const tidied = (value: string) =>
  value.replace(
    /\brgb\((\d+), (\d+), (\d+)\)/g,
    (_, red: string, green: string, blue: string) => `#${hex(red)}${hex(green)}${hex(blue)}`,
  );

const px = (length: number) => `${Math.round(length * 1000) / 1000}px`;
const lengthOf = (value: string | undefined) => Number.parseFloat(value ?? "0");
/** As near as the browser writes a length. */
const isSame = (one: number, other: number) => Math.abs(one - other) < 0.01;

/** An image that covers its box, or is held in it, says so: its box may take another size. */
function imageInBox(style: Map<string, string>, box: DesignSize) {
  const [width, height] = (style.get("background-size") ?? "").split(" ").map(lengthOf);
  const [x, y] = (style.get("background-position") ?? "").split(" ").map(lengthOf);
  if (width === undefined || height === undefined || x === undefined || y === undefined) return;
  if (style.get("background-repeat") === "repeat") return;
  const isCentered = isSame(x * 2, box.width - width) && isSame(y * 2, box.height - height);
  const [fitsAcross, fitsDown] = [isSame(width, box.width), isSame(height, box.height)];
  if (!isCentered || (!fitsAcross && !fitsDown)) return;
  const isInside = width <= box.width + 0.01 && height <= box.height + 0.01;
  style.set("background-size", isInside && !(fitsAcross && fitsDown) ? "contain" : "cover");
  style.set("background-position", "center");
}

export interface DesignCode {
  readonly root: CodeTag;
  /** The address of each image, which the tree calls `image:` and its number here. */
  readonly images: ReadonlyArray<string>;
  /** Whether it follows the width of the page it is put in. */
  readonly isFluid: boolean;
  /** Whether a part of it does not follow: put by hand, or with a width of its own. */
  readonly hasFixedParts: boolean;
}

/** Fails for a drawing that holds something no code is written for yet. */
export function codeTree(drawing: PreparedDrawing): DesignCode {
  const { node: top, area, html, shown: seen } = drawing;
  const nodes = new Map<string, DesignNode>();
  const holders = new Map<string, DesignNode>();
  const visit = (node: DesignNode) => {
    nodes.set(node.element.id, node);
    for (const child of node.children) {
      holders.set(child.element.id, node);
      visit(child);
    }
  };
  visit(top);
  const isSeen = ({ element, children }: DesignNode): boolean =>
    seen.ids.has(element.id) || children.some(isSeen);
  const colors = codeColors(top, isSeen);
  /** The element that a tag draws, or draws a part of. */
  const nodeOf = (element: Element) =>
    nodes.get(element.closest("[data-design-element]")?.getAttribute("data-design-element") ?? "");

  const page = new DOMParser().parseFromString(html, "application/xhtml+xml").documentElement;
  const drawn = page.firstElementChild;
  if (drawn === null || page.localName !== "div") throw new Error("Nothing was drawn");
  // Ids of this code alone: another drawing may be on the same page.
  let sum = 0;
  for (let at = 0; at < html.length; at++) sum = (Math.imul(sum, 31) + html.charCodeAt(at)) | 0;
  const ids = new Map<string, string>();
  const idOf = (id: string) => {
    const own = ids.get(id) ?? `art-${(sum >>> 0).toString(36)}-${ids.size + 1}`;
    ids.set(id, own);
    return own;
  };
  const partOf = (_: string, id: string) => `url(#${idOf(id)})`;
  const known = (value: string) => {
    if (value.replace(QUOTED, "").replace(KEPT, "").includes("url(")) {
      throw new Error("An unknown address");
    }
    return value;
  };
  const images: Array<string> = [];
  const keptImage = (address: string) => {
    if (!IMAGE.test(address)) throw new Error("An unknown address");
    if (!images.includes(address)) images.push(address);
    return `image:${images.indexOf(address)}`;
  };
  /** A quote inside a name is written another way, so this is always the start of an address. */
  const withoutImages = (css: string) => {
    const [before, ...rest] = css.split('url("data:');
    return rest.reduce((said, part) => {
      const end = part.indexOf('"');
      return `${said}url(${keptImage(`data:${part.slice(0, end)}`)}${part.slice(end + 1)}`;
    }, before!);
  };

  const styleOf = (element: Element): Map<string, string> => {
    const style = new Map<string, string>();
    for (const name of element.classList) {
      const does = CLASSES[name];
      if (does === undefined) throw new Error("A class that no code says");
      for (const [setting, value] of Object.entries(does)) style.set(setting, value);
    }
    const node = nodeOf(element);
    if (node !== undefined && element.hasAttribute("data-design-element")) {
      for (const [name, value] of colors.changedBy(node)) style.set(name, value);
    }
    const { cssText } = (element as HTMLElement | SVGElement).style;
    for (const [setting, value] of settingsIn(withoutImages(cssText))) {
      if (setting === "font-family") {
        // Under the names a page can have them by: that of an imported one here is worth nothing there.
        style.set(
          setting,
          withKnownNames(known(value)).replace(/^"?design-font-[0-9a-f]+"?, /, ""),
        );
        continue;
      }
      const said = tidied(known(value.replace(PART_IN_STYLE, partOf)));
      style.set(setting, node === undefined ? said : colors.named(node, setting, said));
    }
    return style;
  };
  const attributesOf = (element: Element) => {
    const attributes = new Map<string, string>();
    for (const { name, value } of element.attributes) {
      if (["class", "style", "xmlns"].includes(name) || name.startsWith("data-design-")) continue;
      if (!ATTRIBUTES.has(name)) throw new Error("An attribute that no code says");
      if (name === "id") attributes.set(name, idOf(value));
      else if (name === "href") attributes.set(name, keptImage(value));
      else attributes.set(name, known(value.replace(PART, partOf)));
    }
    return attributes;
  };

  /** `box` is that of the element it is a part of, when that one may take another size. */
  const tagOf = (element: Element, box: DesignSize | null): CodeTag | null => {
    const id = element.getAttribute("data-design-element");
    const node = id === null ? undefined : nodes.get(id);
    if (node !== undefined) return isSeen(node) ? elementTag(element, node) : roomOf(node);
    const tag = plainTag(element, box);
    const isShape =
      element.localName === "svg" && element.querySelector(":scope > path, :scope > g") !== null;
    return isShape && box !== null ? stretched(tag, box) : tag;
  };
  const plainTag = (element: Element, box: DesignSize | null): CodeTag => {
    const { localName: tag } = element;
    if (!TAGS.has(tag)) throw new Error("A tag that no code says");
    const style = styleOf(element);
    if (box !== null && style.has("background-image")) imageInBox(style, box);
    return { tag, attributes: attributesOf(element), style, held: heldBy(element, box) };
  };
  const heldBy = (element: Element, box: DesignSize | null) =>
    [...element.childNodes].flatMap((child): ReadonlyArray<CodeTag | string> => {
      if (child instanceof Text) return child.data === "" ? [] : [child.data];
      const tag = child instanceof Element ? tagOf(child, box) : null;
      // An SVG with nothing in it is that of strokes, for an image that has none.
      return tag === null || (tag.tag === "svg" && tag.held.length === 0) ? [] : [brief(tag)];
    });

  /** A shape that goes with the size of its box, with strokes as wide as they were. */
  const stretched = (tag: CodeTag, { width, height }: DesignSize): CodeTag => ({
    ...tag,
    attributes: new Map([
      ...tag.attributes,
      ["viewBox", `0 0 ${Math.max(1, width)} ${Math.max(1, height)}`],
      ["preserveAspectRatio", "none"],
    ]),
    held: tag.held.map((part) =>
      typeof part === "string" || part.tag !== "path"
        ? part
        : {
            ...part,
            attributes: new Map([...part.attributes, ["vector-effect", "non-scaling-stroke"]]),
          },
    ),
  });

  /** The layout that places an element. A line that hangs on others is over it. */
  const layoutOver = (element: DesignNode["element"]) =>
    isRoutedLine(element) ? null : autoLayoutOf(holders.get(element.id)?.element);

  let hasFixedParts = false;
  /**
   * Of an element that leaves nothing to see, code has the room it takes in a frame that lays it out,
   * and none of its words.
   */
  const roomOf = ({ element, box, outline }: DesignNode): CodeTag | null => {
    const holder = layoutOver(element);
    if (holder === null) return null;
    const isPutWhole = isDesignGroup(element.type) || box.rotation !== 0;
    const room = isPutWhole ? uprightAround(placeIn(PAGE_SPACE, outline)) : box;
    const size = { ...designSizeCss(element, holder, room) };
    if (size.width !== undefined) hasFixedParts = true;
    if (size.width === "max-content") size.width = px(room.width);
    if (size.height === undefined) size["min-height"] ??= px(room.height);
    return { tag: "div", attributes: new Map(), style: new Map(Object.entries(size)), held: [] };
  };

  const elementTag = (element: Element, node: DesignNode): CodeTag => {
    const around = layoutOver(node.element);
    const own = autoLayoutOf(node.element);
    const isTop = node === top;
    const { element: said, box } = node;
    const isPutWhole = isDesignGroup(said.type) || box.rotation !== 0;
    // Where it was put, unless a frame lays it out or it is laid out for the page itself.
    const isPlaced = isPutWhole || (isTop ? own === null : around === null);
    if (isPlaced) {
      if (!isTop) hasFixedParts = true;
      const tag = plainTag(element, null);
      const shown = own === null ? tag : laidOut(tag, element, own);
      if (isTop) return isPutWhole || !UPRIGHT.has(said.type) ? inArea(shown) : atTop(shown);
      return around === null ? shown : inRoom(shown, node);
    }

    const size: Record<string, string> = isTop
      ? topSize(node)
      : { ...designSizeCss(said, around, { width: box.width, height: box.height }) };
    if (!isTop && size.width !== undefined) hasFixedParts = true;
    const isFixed = ["width", "height"].every((side) => size[side]?.endsWith("px"));
    const tag = plainTag(element, isFixed ? null : box);
    const style = new Map([["position", "relative"], ...tag.style]);
    style.set("position", "relative");
    for (const setting of ["left", "top", "width", "height", "transform", "transform-origin"]) {
      style.delete(setting);
    }
    if (said.type === "line") {
      // An SVG without a height draws nothing, and a line takes none.
      size.height = "1px";
      size["margin-bottom"] = "-1px";
    }
    for (const [setting, value] of Object.entries(size)) style.set(setting, value);
    const placed = { ...(hasEmptyEnd(node) ? withLastLine(tag) : tag), style };
    const shown = tag.tag === "svg" && !isFixed ? stretched(placed, box) : placed;
    return own === null ? shown : laidOut(shown, element, own);
  };

  /** What a frame that lays out says goes on what holds its elements: itself, or the part that cuts. */
  const laidOut = (
    tag: CodeTag,
    element: Element,
    layout: NonNullable<ReturnType<typeof autoLayoutOf>>,
  ): CodeTag => {
    const rules = Object.entries(designLayoutCss(layout));
    const last = element.lastElementChild;
    const isCut =
      last?.localName === "div" &&
      !last.hasAttribute("data-design-element") &&
      last.querySelector(":scope > [data-design-element]") !== null;
    if (!isCut) return { ...tag, style: new Map([...tag.style, ...rules]) };
    // In the flow, so the frame is still as large as what it holds.
    const inFlow = (part: CodeTag | string): CodeTag | string => {
      if (typeof part === "string") return part;
      const style = new Map([...part.style, ...rules]);
      style.delete("inset");
      style.set("position", "relative");
      return brief({ ...part, style });
    };
    const style = new Map([
      ...tag.style,
      ["display", "grid"],
      ["grid-template", "minmax(0, 1fr) / minmax(0, 1fr)"],
    ]);
    return {
      ...tag,
      style,
      held: tag.held.map((part, index) => (index === tag.held.length - 1 ? inFlow(part) : part)),
    };
  };

  /** What takes the room of the upright box around it, as its frame counts it. */
  const inRoom = (tag: CodeTag, { outline }: DesignNode): CodeTag => {
    const room = uprightAround(placeIn(PAGE_SPACE, outline));
    const style = new Map(tag.style);
    style.set("left", px(lengthOf(style.get("left")) - room.x));
    style.set("top", px(lengthOf(style.get("top")) - room.y));
    return held(tag, style, [
      ["flex", "none"],
      ["width", px(room.width)],
      ["height", px(room.height)],
    ]);
  };
  /** The same around all that the drawing shows. */
  const inArea = (tag: CodeTag): CodeTag => {
    const style = new Map(tag.style);
    style.set("left", px(lengthOf(style.get("left")) - area.x));
    style.set("top", px(lengthOf(style.get("top")) - area.y));
    return held(tag, style, [
      ["width", px(area.width)],
      ["height", px(area.height)],
    ]);
  };
  const held = (
    tag: CodeTag,
    style: CodeStyle,
    room: ReadonlyArray<readonly [string, string]>,
  ): CodeTag => ({
    tag: "div",
    attributes: new Map(),
    style: new Map([["position", "relative"], ...room]),
    held: [brief({ ...tag, style })],
  });
  /** A box goes where the page puts it. */
  const atTop = (tag: CodeTag): CodeTag => {
    const style = new Map(tag.style);
    style.set("position", "relative");
    for (const setting of ["left", "top"]) style.delete(setting);
    return { ...tag, style };
  };

  const shown = elementTag(drawn, top);
  const text = [...settingsIn(page.getAttribute("style") ?? "")].filter(
    ([setting, value]) => setting in USUAL && USUAL[setting] !== value,
  );
  return {
    root: brief({ ...shown, style: new Map([...colors.variables, ...shown.style, ...text]) }),
    images,
    isFluid: autoLayoutOf(top.element) !== null && top.box.rotation === 0,
    hasFixedParts,
  };
}

const UPRIGHT = new Set(["frame", "rectangle", "ellipse", "text"]);

/** As wide as it was drawn, on a page that has the room. What it holds may need more height there. */
function topSize({ element, box, children }: DesignNode): Record<string, string> {
  const { width, height } = designSizeCss(element, null, box);
  const end = Math.max(
    ...children.map(({ element: { props }, outline }) => {
      const { y, height: tall } = uprightAround(placeIn(PAGE_SPACE, outline));
      return props.hidden === true ? 0 : y + tall;
    }),
  );
  // One that does not show all it holds would show it if it could grow.
  const isPast = end > box.height + 0.01;
  return {
    width: width ?? "auto",
    "max-width": "100%",
    ...(height !== undefined && { [isPast ? "height" : "min-height"]: height }),
  };
}

/** An empty last line takes its height too, where nothing else says how tall a text is. */
function hasEmptyEnd({ element }: DesignNode): boolean {
  if (element.type !== "text") return false;
  const text = runsOf(element.props)
    .map(({ text: part }) => part)
    .join("");
  return text === "" || text.endsWith("\n");
}
/** In the last part of the text, whose letters are as tall as the line. */
function withLastLine(tag: CodeTag): CodeTag {
  const last = tag.held.at(-1);
  const isInside = last !== undefined && typeof last !== "string";
  return {
    ...tag,
    held: isInside ? [...tag.held.slice(0, -1), withLastLine(last)] : [...tag.held, "\u200b"],
  };
}
