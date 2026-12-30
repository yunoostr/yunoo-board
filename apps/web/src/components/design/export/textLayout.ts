/** Where the browser puts each line of a text: an SVG breaks no lines of its own. */
import type { DesignProps } from "@yunoo/contracts";

import { type DesignColorPaint, isClear, letterPaint, letterPaints } from "../designPaint";
import { type DesignRun, runsOf } from "../designText";
import type { DesignNode } from "../designTree";
import { listItems, MARKER_SPACE } from "../text/designLists";
import type { DesignRect } from "../designView";

/** What is written in one go: on one line, with one look. */
export interface TextPiece {
  readonly run: DesignRun;
  /** What stands before a line of a list. No line goes under or through it. */
  readonly isMarker: boolean;
  readonly text: string;
  /** Where the writing starts: on the right for a text written from right to left. */
  readonly x: number;
  readonly baseline: number;
  readonly font: {
    readonly family: string;
    readonly size: string;
    readonly weight: string;
    readonly italic: boolean;
    readonly letterSpacing: string;
  };
  /** From back to front. Never none: what is not painted is no piece. */
  readonly paints: ReadonlyArray<DesignColorPaint>;
  /** Where its letters are, in the text's own space. */
  readonly ink: DesignRect;
}
export interface TextLayout {
  readonly pieces: ReadonlyArray<TextPiece>;
  readonly isRightToLeft: boolean;
}

/** How far down a line its letters stand, for one font. */
function ascentOf(span: HTMLElement): number {
  const line = document.createElement("div");
  Object.assign(line.style, { position: "absolute", whiteSpace: "nowrap" });
  const sample = span.cloneNode(false) as HTMLElement;
  const foot = document.createElement("span");
  Object.assign(foot.style, { display: "inline-block", width: "0", height: "0" });
  sample.append("x", foot);
  line.append(sample);
  span.parentElement!.append(line);
  const range = document.createRange();
  range.selectNode(sample.firstChild!);
  const ascent = foot.getBoundingClientRect().bottom - range.getBoundingClientRect().top;
  line.remove();
  return ascent;
}

const startsPair = (text: string, at: number) => {
  const code = text.charCodeAt(at);
  return code >= 0xd800 && code < 0xdc00;
};

/** Cuts `text` from `start` to `end` where the browser broke the line. */
function* linesOf(node: Text, start: number, end: number) {
  const range = document.createRange();
  const rectOf = (from: number, to: number) => {
    range.setStart(node, from);
    range.setEnd(node, to);
    return range.getBoundingClientRect();
  };
  const topAt = (at: number) => {
    const from = at > start && startsPair(node.data, at - 1) ? at - 1 : at;
    return rectOf(from, from + (startsPair(node.data, from) ? 2 : 1)).top;
  };
  for (let from = start; from < end;) {
    const top = topAt(from);
    // The last letter that is still on this line: a text of a book's length has many of them.
    let [on, past] = [from, end];
    while (past - on > 1) {
      const middle = (on + past) >> 1;
      if (Math.abs(topAt(middle) - top) < 0.5) on = middle;
      else past = middle;
    }
    yield { from, to: past, rectOf };
    from = past;
  }
}

/**
 * The marker of a line, as the browser puts it: right before the text, with the looks of the line and
 * not those of its first part. It is no element that could be measured, so a copy is.
 */
function markerOf(line: HTMLElement, marker: string, corner: DOMRect, isRightToLeft: boolean) {
  const copy = document.createElement("span");
  Object.assign(copy.style, { position: "absolute", whiteSpace: "pre", textTransform: "none" });
  copy.textContent = marker + MARKER_SPACE;
  line.append(copy);
  const { width } = copy.getBoundingClientRect();
  copy.remove();
  const { left, right } = line.getBoundingClientRect();
  const x = isRightToLeft ? right + width : left - width;
  return { x: x - corner.left, width };
}

/** What each part of a line is, when its spaces are not all of one width. */
const WORDS = /[^\s]+/g;
const NO_TABS = /[^\t]+/g;

/**
 * `drawn` is the text as `DesignShape` draws it, on the page and not turned. `ascents` keeps what was
 * measured of each font.
 */
export function textLayout(
  { element: { props }, box }: DesignNode,
  drawn: Element,
  ascents: Map<string, number>,
): TextLayout {
  const corner = drawn.getBoundingClientRect();
  const isRightToLeft = getComputedStyle(drawn).direction === "rtl";
  const pieces: Array<TextPiece> = [];
  // Says where the letters themselves are: the room a font keeps for them is taller, or too narrow
  // for one that leans.
  const pen = document.createElement("canvas").getContext("2d");
  const items = listItems(props, runsOf(props));
  /** What each `span` of the drawing writes. */
  const runs = items?.flatMap(({ parts }) => parts) ?? runsOf(props);
  const fills = letterPaints(props.fills, box);
  // Letters cut out of a background have it under a color of their own too.
  const under = letterPaint(props.fills, box).background === undefined ? [] : fills;
  /** Whether a word is under way: only its first letter is made a capital. */
  let isInWord = false;
  const recased = (text: string, transform: string) => {
    let said = "";
    for (const letter of text) {
      const isLetter = /[\p{L}\p{N}\p{M}'’]/u.test(letter);
      said +=
        transform === "uppercase" || (transform === "capitalize" && isLetter && !isInWord)
          ? letter.toUpperCase()
          : transform === "lowercase"
            ? letter.toLowerCase()
            : letter;
      isInWord = isLetter;
    }
    return said;
  };
  const ascentIn = (span: HTMLElement) => {
    const { fontFamily, fontSize, fontWeight, fontStyle } = getComputedStyle(span);
    const key = [fontFamily, fontSize, fontWeight, fontStyle].join();
    const known = ascents.get(key);
    if (known !== undefined) return known;
    const ascent = ascentOf(span);
    ascents.set(key, ascent);
    return ascent;
  };
  const paintsIn = (color: DesignProps[string] | undefined) =>
    typeof color !== "string"
      ? fills
      : isClear(color, 1)
        ? under
        : [...under, { id: "own", color, opacity: 1 }];
  const lines = drawn.querySelectorAll<HTMLElement>("[data-design-item]");
  items?.forEach(({ marker, parts: [first], style: { color } }, index) => {
    const line = lines[index];
    const span = line?.querySelector("span");
    const node = span?.firstChild;
    const paints = paintsIn(color);
    if (line === undefined || !span || !(node instanceof Text) || paints.length === 0) return;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, startsPair(node.data, 0) ? 2 : 1);
    const baseline = range.getBoundingClientRect().top - corner.top + ascentIn(span);
    const { x, width } = markerOf(line, marker, corner, isRightToLeft);
    const style = getComputedStyle(line);
    if (pen !== null) {
      pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    }
    const letters = pen?.measureText(marker);
    const above = letters?.actualBoundingBoxAscent ?? ascentIn(span);
    pieces.push({
      run: first!,
      isMarker: true,
      text: marker,
      x,
      baseline,
      font: {
        family: style.fontFamily,
        size: style.fontSize,
        weight: style.fontWeight,
        italic: style.fontStyle !== "normal",
        letterSpacing: style.letterSpacing,
      },
      paints,
      ink: {
        x: isRightToLeft ? x - width : x,
        y: baseline - above,
        width,
        height: above + (letters?.actualBoundingBoxDescent ?? 0),
      },
    });
  });
  drawn.querySelectorAll("span").forEach((span, index) => {
    const run = runs[index];
    const node = span.firstChild;
    if (run === undefined || !(node instanceof Text)) return;
    const style = getComputedStyle(span);
    const { fontFamily, fontSize, fontWeight, fontStyle, letterSpacing } = style;
    const ascent = ascentIn(span);
    const paints = paintsIn(run.settings.color);
    if (paints.length === 0) return;
    const isItalic = fontStyle !== "normal";
    const isUnderlined = style.textDecorationLine !== "none";
    if (pen !== null) pen.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
    const wanted = style.textAlign === "justify" ? WORDS : NO_TABS;
    for (const paragraph of node.data.matchAll(/[^\n]+/g)) {
      const start = paragraph.index;
      const end = start + paragraph[0].length;
      for (const { from, to, rectOf } of linesOf(node, start, end)) {
        // The spaces a line was broken at hang past it: no line goes under or through them.
        const line = node.data.slice(from, to);
        for (const part of (to < end ? line.trimEnd() : line).matchAll(wanted)) {
          if (part.index > 0) isInWord = false;
          const rect = rectOf(from + part.index, from + part.index + part[0].length);
          const text = recased(part[0], style.textTransform);
          if (text.trim() === "" || rect.width === 0) continue;
          const y = rect.top - corner.top;
          const letters = pen?.measureText(text);
          const above = letters?.actualBoundingBoxAscent ?? ascent;
          const room = rect.height - ascent;
          const below = isUnderlined ? room : (letters?.actualBoundingBoxDescent ?? room);
          const before = Math.max(0, letters?.actualBoundingBoxLeft ?? 0);
          pieces.push({
            run,
            isMarker: false,
            text,
            x: (isRightToLeft ? rect.right : rect.left) - corner.left,
            baseline: y + ascent,
            font: {
              family: fontFamily,
              size: fontSize,
              weight: fontWeight,
              italic: isItalic,
              letterSpacing,
            },
            paints,
            ink: {
              x: rect.left - corner.left - before,
              y: y + ascent - above,
              width: before + Math.max(rect.width, letters?.actualBoundingBoxRight ?? 0),
              height: above + below,
            },
          });
        }
        isInWord &&= !/\s$/.test(node.data.slice(from, to));
      }
      isInWord = false;
    }
  });
  return { pieces, isRightToLeft };
}
