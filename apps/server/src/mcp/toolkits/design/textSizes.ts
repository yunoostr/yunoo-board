/**
 * How large a text is, for a server that cannot measure one: the size a screen saved, as long as
 * nothing changed what it depends on, or else an estimate.
 */
import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { patchDesignProps } from "@yunoo/shared/designElement";
import { DEFAULT_DESIGN_FONT, designFontNamed, designListIndent } from "@yunoo/shared/designFonts";
import {
  type DesignAutoLayout,
  type DesignLayoutSize,
  naturalSides,
  stretchedSides,
  unstretched,
} from "@yunoo/shared/designLayout";
import { textStyleSettings } from "@yunoo/shared/designLibrary";
import { DESIGN_NOTE, isDesignNote } from "@yunoo/shared/designNotes";
import * as Result from "effect/Result";

import { boxOf, runsOf } from "./designTree.ts";

const numberOr = (value: DesignProps[string] | undefined, other: number) =>
  typeof value === "number" ? value : other;

/** The sides a text gives itself. In the file they are what a screen measured last. */
const measuredSides = ({ grow }: DesignProps): ReadonlyArray<"width" | "height"> =>
  grow === "width" ? ["width", "height"] : grow === "height" ? ["height"] : [];

/** Settings that leave a text as large as it is. Any other, one of a later version too, may not. */
const HARMLESS: ReadonlyArray<string> = [
  "name",
  "x",
  "y",
  "rotation",
  "opacity",
  "hidden",
  "fills",
  "strokes",
  "effects",
  "align",
  "verticalAlign",
];

/**
 * What a bot sets on an element, and takes away the size a screen measured on a text as it was
 * before. The next call, this bot's or another's, then knows that nobody has measured this one.
 */
export function withoutMeasured(
  type: string,
  current: DesignProps,
  patch: DesignProps,
): DesignProps {
  if (type !== "text" || Object.keys(patch).every((name) => HARMLESS.includes(name))) return patch;
  const next = Result.getOrElse(patchDesignProps(type, current, patch), () => current);
  const sides: ReadonlyArray<string> = measuredSides(next);
  const kept = Object.entries(patch).filter(([name]) => !sides.includes(name));
  const gone = sides.filter((side) => current[side] !== undefined);
  return Object.fromEntries([...kept, ...gone.map((side) => [side, null] as const)]);
}

/**
 * An element as it is seen, `seen`, and not as it was `saved`. A text that follows a style which
 * changed since was measured as it was before: no size of it is known any more.
 */
export function asSeen(saved: DesignElement, seen: DesignElement): DesignElement {
  if (seen === saved || seen.type !== "text") return seen;
  const isSame = Object.entries(textStyleSettings(seen.props)).every(
    ([key, value]) => JSON.stringify(value) === JSON.stringify(saved.props[key] ?? null),
  );
  if (isSame) return seen;
  const measured: ReadonlyArray<string> = measuredSides(seen.props);
  return {
    ...seen,
    props: Object.fromEntries(
      Object.entries(seen.props).filter(([name]) => !measured.includes(name)),
    ),
  };
}

/** The size a screen gave a text on its own lines, or in `width`. */
export function savedSize(
  element: DesignElement,
  width: number | null,
): DesignLayoutSize | undefined {
  const { width: across, height } = boxOf(element);
  const { grow } = element.props;
  if (across === undefined || height === undefined) return undefined;
  if (width === null) return grow === "width" ? { width: across, height } : undefined;
  const isMeasured = grow === "width" || grow === "height";
  return isMeasured && Math.abs(across - width) < 1 ? { width, height } : undefined;
}

/**
 * What a text says of its size once the frame of `layout` lets it go, `place` large in it. A side that
 * was estimated is not written down, or it would pass for one that is known: the text is told to grow
 * that way, so the screen measures it. `isTallKnown` when no estimate had a part in how high it is.
 */
export function freedText(
  element: DesignElement,
  layout: DesignAutoLayout,
  place: DesignLayoutSize,
  isTallKnown: boolean,
): DesignProps {
  const { props } = element;
  const natural = naturalSides(element, layout);
  const isWideKnown =
    props.grow === "width"
      ? savedSize(element, null) !== undefined
      : !natural.includes("horizontal");
  const { grow } = unstretched(element, stretchedSides(element, layout));
  if (grow !== undefined && isWideKnown && isTallKnown) {
    return { grow, width: place.width, height: place.height };
  }
  if (props.grow !== "width" && !isWideKnown) return { grow: "width", width: null, height: null };
  if (measuredSides(props).length > 0) {
    const isKept = savedSize(element, props.grow === "width" ? null : place.width) !== undefined;
    return {
      width: place.width,
      height: place.height,
      ...Object.fromEntries(
        measuredSides(props).map((side) => [side, isKept ? props[side]! : null] as const),
      ),
    };
  }
  return natural.includes("vertical")
    ? { grow: "height", width: place.width, height: null }
    : { width: place.width, height: place.height };
}

/** A text that a screen measures, with an estimate for each side that it has not saved. */
export function withEstimate(element: DesignElement): DesignElement {
  const { type, props } = element;
  const isKnown = measuredSides(props).every((side) => props[side] !== undefined);
  if (type !== "text" || isKnown) return element;
  const { width } = props;
  const { height, ...estimated } = estimatedSize(
    element,
    props.grow === "height" && typeof width === "number" ? width : null,
  );
  return { ...element, props: { ...estimated, ...props, height } };
}

interface Line {
  readonly used: number;
  readonly height: number;
}

/** With the sheet around it for a note. */
export function estimatedSize(element: DesignElement, width: number | null): DesignLayoutSize {
  if (!isDesignNote(element)) return estimatedWords(element, width);
  const letters = numberOr(element.props.fontSize, 16);
  const around = 2 * DESIGN_NOTE.padding * letters;
  const words = estimatedWords(element, width === null ? null : Math.max(1, width - around));
  return {
    width: width ?? words.width + around,
    height: Math.max(DESIGN_NOTE.height * letters, words.height + around),
  };
}

/** From the usual width of a letter in each font, word by word, as a screen breaks lines. */
function estimatedWords({ props }: DesignElement, width: number | null): DesignLayoutSize {
  const letterOf = (settings: DesignProps) => {
    const { fontFamily, fontSize, letterSpacing, lineHeight } = { ...props, ...settings };
    const size = numberOr(fontSize, 16);
    const named = typeof fontFamily === "string" ? designFontNamed(fontFamily) : undefined;
    const { letter } = named ?? DEFAULT_DESIGN_FONT;
    return {
      across: size * Math.max(0, letter + numberOr(letterSpacing, 0)),
      height: size * numberOr(lineHeight, 1.2),
    };
  };
  const runs = runsOf(props);
  const items = runs.reduce((count, { text }) => count + text.split("\n").length - 1, 1);
  const indent = designListIndent(props, items) * numberOr(props.fontSize, 16);
  const room = width === null ? Number.POSITIVE_INFINITY : Math.max(1, width - indent);

  const lines: Array<Line> = [];
  let line: Line = { used: 0, height: 0 };
  let word: Line = { used: 0, height: 0 };
  const endLine = () => {
    lines.push(line);
    line = { used: 0, height: 0 };
  };
  const endWord = () => {
    if (line.used > 0 && line.used + word.used > room) endLine();
    line = { used: line.used + word.used, height: Math.max(line.height, word.height) };
    word = { used: 0, height: 0 };
    // A word longer than a line is cut.
    while (line.used > room) {
      const { used, height } = line;
      line = { used: room, height };
      endLine();
      line = { used: used - room, height };
    }
  };
  for (const run of runs) {
    const { across, height } = letterOf(run.settings);
    for (const character of run.text) {
      if (character === "\n") {
        endWord();
        line = { used: line.used, height: Math.max(line.height, height) };
        endLine();
      } else if (character === " ") {
        endWord();
        // At the end of a line it takes no room.
        line = { used: Math.min(room, line.used + across), height: Math.max(line.height, height) };
      } else word = { used: word.used + across, height: Math.max(word.height, height) };
    }
  }
  endWord();
  endLine();
  const empty = letterOf({}).height;
  // Without what adding shares leaves behind the last digit.
  const whole = (length: number) => Math.ceil(length - 1e-6);
  return {
    width: whole(width ?? indent + Math.max(...lines.map(({ used }) => used))),
    height: whole(lines.reduce((total, { height }) => total + (height || empty), 0)),
  };
}
