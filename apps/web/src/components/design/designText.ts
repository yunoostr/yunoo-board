/** How a text is drawn, how much room it takes, and what typing in it changes. */
import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { DESIGN_NOTE, isDesignNote } from "@yunoo/shared/designNotes";
import { placeDesignElements } from "@yunoo/shared/designOrder";
import { type DesignRun, runsOf, stretch, textOf } from "@yunoo/shared/designRuns";
import type { CSSProperties } from "react";

import { letterPaint } from "./designPaint";
import { type DesignSize, rectOf } from "./designView";
import { fontStack } from "./fonts/designFonts";
import { listItems } from "./text/designLists";

export { type DesignRun, editedRuns, runsOf, textOf } from "@yunoo/shared/designRuns";

const NO_SIZE = { width: 0, height: 0 };

type Json = DesignProps[string];
type Settings = { readonly [key: string]: Json };

/** What a text is that does not say it. */
const UNSAID = {
  fontWeight: 400,
  fontSize: 16,
  lineHeight: 1.2,
  letterSpacing: 0,
  transform: "none",
  decoration: "none",
} satisfies Settings;
export type DesignTextSetting = keyof typeof UNSAID;

/** What an element is called, or the first line of a text without a name. Null when neither says a thing. */
export function layerName({ type, props }: Pick<DesignElement, "type" | "props">): string | null {
  if (typeof props.name === "string" && props.name !== "") return props.name;
  const text = type === "text" ? textOf(props).trim().split("\n")[0]!.slice(0, 200) : "";
  return text === "" ? null : text;
}

/** A setting of a whole text, or null when its parts differ. */
export function textSetting(props: DesignProps, name: DesignTextSetting): Json {
  const own = props[name] ?? UNSAID[name];
  const [first = own, ...others] = runsOf(props).map(({ settings }) => settings[name] ?? own);
  return others.every((value) => value === first) ? first : null;
}
/** Sets it for the whole text: parts that say otherwise no longer do. */
export function textSettingPatch(
  props: DesignProps,
  name: DesignTextSetting,
  value: string | number,
): DesignProps {
  const own = runsOf(props).filter(({ settings }) => name in settings);
  return {
    [name]: value === UNSAID[name] ? null : value,
    ...(own.length > 0 && {
      runs: Object.fromEntries(own.map(({ id }) => [id, { [name]: null }])),
    }),
  };
}

/** Only what the settings say, so a run keeps the rest of its text's. */
const saidStyle = (settings: Settings): CSSProperties => {
  const { fontFamily, fontWeight, fontSize, italic, lineHeight, letterSpacing } = settings;
  const { transform, decoration } = settings;
  return {
    ...(typeof fontFamily === "string" && { fontFamily: fontStack(settings) }),
    ...(typeof fontWeight === "number" && { fontWeight }),
    ...(typeof fontSize === "number" && { fontSize: `${fontSize}px` }),
    ...(typeof italic === "boolean" && { fontStyle: italic ? "italic" : "normal" }),
    ...(typeof lineHeight === "number" && { lineHeight: String(lineHeight) }),
    ...(typeof letterSpacing === "number" && { letterSpacing: `${letterSpacing}em` }),
    ...((transform === "none" ||
      transform === "uppercase" ||
      transform === "lowercase" ||
      transform === "capitalize") && { textTransform: transform }),
    ...((decoration === "none" || decoration === "underline" || decoration === "line-through") && {
      textDecorationLine: decoration,
    }),
  };
};
export const runStyle = ({ settings }: DesignRun): CSSProperties => ({
  ...saidStyle(settings),
  ...(typeof settings.color === "string" && { color: settings.color }),
});

/** Says everything, so nothing comes from the interface around it. */
export function textStyle(props: DesignProps): CSSProperties {
  const { align, grow } = props;
  return {
    fontFamily: fontStack({}),
    fontWeight: UNSAID.fontWeight,
    fontSize: `${UNSAID.fontSize}px`,
    fontStyle: "normal",
    lineHeight: String(UNSAID.lineHeight),
    letterSpacing: "normal",
    textTransform: "none",
    textAlign: align === "center" || align === "end" || align === "justify" ? align : "start",
    whiteSpace: grow === "width" ? "pre" : "pre-wrap",
    overflowWrap: "anywhere",
    // The same line breaks at every zoom.
    textRendering: "geometricPrecision",
    // While it is typed. A drawn text whose letters are cut out of its fills says so itself.
    color: letterPaint(props.fills, NO_SIZE).color,
    ...saidStyle(props),
    ...(isDesignNote({ type: "text", props }) && {
      padding: `${DESIGN_NOTE.padding}em`,
      minHeight: `${DESIGN_NOTE.height}em`,
      boxSizing: "border-box",
    }),
  };
}

/** The sheet that a note is written on. */
export const noteOf = (
  element: Pick<DesignElement, "type" | "props">,
): { readonly color: string; readonly radius: number } | null => {
  const { note, fontSize } = element.props;
  const size = typeof fontSize === "number" ? fontSize : UNSAID.fontSize;
  return isDesignNote(element) ? { color: String(note), radius: size * DESIGN_NOTE.radius } : null;
};

let ruler: HTMLElement | null = null;
/** The room a text takes: on its own lines, or in `width` when it is given. */
export function measuredText(props: DesignProps, width: number | null): DesignSize {
  if (ruler === null) {
    ruler = document.createElement("div");
    ruler.ariaHidden = "true";
    Object.assign(ruler.style, {
      position: "fixed",
      insetInlineStart: "0",
      top: "0",
      visibility: "hidden",
      pointerEvents: "none",
      contain: "layout style",
    });
    document.body.append(ruler);
  }
  const box = document.createElement("div");
  Object.assign(box.style, textStyle(props), {
    width: width === null ? "max-content" : `${width}px`,
  });
  const write = (runs: ReadonlyArray<DesignRun>, into: HTMLElement) => {
    for (const run of runs) {
      const part = document.createElement("span");
      Object.assign(part.style, runStyle(run));
      part.textContent = run.text;
      into.append(part);
    }
  };
  const runs = runsOf(props);
  const items = listItems(props, runs);
  if (items === null) {
    write(runs, box);
    // A last empty line, or no text at all, still takes a line.
    const text = textOf(props);
    if (text === "" || text.endsWith("\n")) box.append("\u200b");
  } else {
    for (const { parts, style } of items) {
      const line = document.createElement("div");
      Object.assign(line.style, style);
      write(parts, line);
      box.append(line);
    }
  }
  ruler.replaceChildren(box);
  const taken = box.getBoundingClientRect();
  ruler.replaceChildren();
  return { width: width ?? Math.ceil(taken.width), height: Math.ceil(taken.height) };
}

/** Texts whose width, height or neither follows what they say. Fonts differ from one device to
 *  another, so the size they take here counts, not the one that is written down. */
export function textSize(element: DesignElement): DesignSize {
  const { width, height } = rectOf(element);
  const { grow } = element.props;
  if (typeof document === "undefined") return { width, height };
  if (grow === "width") return measuredText(element.props, null);
  return grow === "height" ? measuredText(element.props, width) : { width, height };
}

const rooms = new WeakMap<
  DesignElement,
  { fonts: number; sizes: Map<number | null, DesignSize> }
>();
/** The room a text takes in a frame that lays it out. Kept, as a frame asks for it at each step. */
export function textRoom(element: DesignElement, width: number | null, fonts: number): DesignSize {
  if (typeof document === "undefined") {
    const { width: across, height } = rectOf(element);
    return { width: width ?? across, height };
  }
  let known = rooms.get(element);
  if (known?.fonts !== fonts) {
    known = { fonts, sizes: new Map() };
    rooms.set(element, known);
  }
  const size = known.sizes.get(width) ?? measuredText(element.props, width);
  known.sizes.set(width, size);
  return size;
}

/**
 * What was typed in the text as it was `opened`, put into the text as it is `now`. Where both changed
 * the same words, what was typed wins.
 */
export function mergedText(opened: string, now: string, typed: string): string {
  const mine = stretch(opened, typed);
  const theirs = stretch(opened, now);
  const isBefore = mine.end <= theirs.start;
  if (!isBefore && mine.start < theirs.end) return typed;
  const shift = isBefore ? 0 : now.length - opened.length;
  return now.slice(0, mine.start + shift) + mine.typed + now.slice(mine.end + shift);
}

/** The first run of a new text. */
export const newRuns = (text: string): Settings => ({
  base: { order: placeDesignElements([], 0).orders[0]!, text },
});
