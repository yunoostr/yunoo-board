/**
 * What is saved once for a whole design file, and what follows it: colors and text styles. They are
 * elements like the others, on a shelf instead of a page, and everything that draws a file reads it
 * through `resolveDesign`, which gives each element the colors and the letters it is seen with.
 */
import {
  DESIGN_TEXT_STYLE_SETTINGS,
  type DesignElement,
  DesignElementId,
  type DesignProps,
} from "@yunoo/contracts";

import { isRoutedLine, withLineEnds } from "./designArrows.ts";
import { isDesignNote } from "./designNotes.ts";
import { DESIGN_COPY, expandDesignCopies, readCopyPart } from "./designCopies.ts";

type Json = DesignProps[string];
type Settings = { readonly [key: string]: Json };
type Elements = ReadonlyMap<string, DesignElement>;

const isSettings = (value: Json | undefined): value is Settings =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Holds what the library lists. No element has this id. */
export const DESIGN_LIBRARY = DesignElementId.make("library");
/**
 * Holds what was deleted and still shows: a saved color or text style, and a component that a copy
 * shows, with all it holds. It is listed nowhere, and what followed it still does: a drawing keeps its
 * look, in light and in dark frames alike.
 */
export const DESIGN_KEPT = DesignElementId.make("library-kept");
export const isDesignShelf = (id: string | null): boolean =>
  id === DESIGN_LIBRARY || id === DESIGN_KEPT;

const SAVED: ReadonlyArray<string> = ["color", "text-style"];
/** Whether elements of this type stand on a shelf, and nowhere else. */
export const isSavedDesign = (type: string): boolean => SAVED.includes(type);
/** The format that a file needs to hold an element of this type, with these settings. */
export const designFormatOf = (type: string, props: DesignProps = {}): number => {
  if (isDesignNote({ type, props }) || isRoutedLine({ type, props })) return 5;
  if (type === "combination" || type === "mask") return 4;
  return type === DESIGN_COPY ? 3 : isSavedDesign(type) ? 2 : 1;
};

export type DesignColorMode = "light" | "dark";

/** What a saved color is in light or dark frames. */
export const savedColorIn = (
  { props }: Pick<DesignElement, "props">,
  mode: DesignColorMode,
): string => {
  const { light, dark } = props;
  const value = mode === "dark" && typeof dark === "string" ? dark : light;
  return typeof value === "string" ? value : "#000000";
};

/** Everything that a text style may say, as `props` say it: null for what they leave unsaid. */
export const textStyleSettings = (props: DesignProps): Record<string, Json> =>
  Object.fromEntries(DESIGN_TEXT_STYLE_SETTINGS.map((key) => [key, props[key] ?? null]));

/** Whether the frames of `parentId` and around it show the saved colors as light or as dark. */
export function designColorMode(
  elements: Pick<Elements, "get">,
  id: string | null,
): DesignColorMode {
  for (let at = id; at !== null;) {
    const element = elements.get(at);
    if (element === undefined) break;
    const { colorMode } = element.props;
    if (element.type === "frame" && (colorMode === "light" || colorMode === "dark")) {
      return colorMode;
    }
    at = element.parentId;
  }
  return "light";
}

const LISTS = ["fills", "strokes", "effects", "runs", "overrides"];

const links = new WeakMap<DesignElement, ReadonlyArray<string>>();
/** The ids of what an element follows. */
export function designLinksOf(element: DesignElement): ReadonlyArray<string> {
  const known = links.get(element);
  if (known !== undefined) return known;
  const found = new Set<string>();
  const look = (value: Json | undefined) => {
    if (!isSettings(value)) return;
    if (typeof value.colorId === "string") found.add(value.colorId);
    for (const inside of Object.values(value)) look(inside);
  };
  for (const list of LISTS) look(element.props[list]);
  if (element.type === "text" && typeof element.props.textStyle === "string") {
    found.add(element.props.textStyle);
  }
  const all = [...found];
  links.set(element, all);
  return all;
}

/** `value` with each color that follows a saved one as that one is now. */
const painted = (value: Json, elements: Elements, mode: DesignColorMode): Json => {
  if (!isSettings(value)) return value;
  const inside = Object.fromEntries(
    Object.entries(value).map(([key, each]) => [key, painted(each, elements, mode)]),
  );
  const saved = typeof value.colorId === "string" ? elements.get(value.colorId) : undefined;
  if (saved?.type !== "color") return inside;
  const alpha = typeof value.color === "string" ? value.color.slice(7) : "";
  return { ...inside, color: savedColorIn(saved, mode) + alpha };
};

const resolvedProps = (
  { type, props }: DesignElement,
  elements: Elements,
  mode: DesignColorMode,
): DesignProps => {
  const next: Record<string, Json> = { ...props };
  for (const list of LISTS) {
    const value = props[list];
    if (value !== undefined) next[list] = painted(value, elements, mode);
  }
  const style = typeof props.textStyle === "string" ? elements.get(props.textStyle) : undefined;
  if (type !== "text" || style?.type !== "text-style") return next;
  for (const [key, value] of Object.entries(textStyleSettings(style.props))) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
};

interface Resolved {
  readonly mode: DesignColorMode;
  /** What it follows, as it was then. */
  readonly saved: ReadonlyArray<DesignElement | undefined>;
  readonly element: DesignElement;
}
const resolved = new WeakMap<DesignElement, Resolved>();
/** The same by the element that came out of it. */
const seenAs = new WeakMap<DesignElement, Resolved>();
const resolvedFiles = new WeakMap<Elements, Elements>();

/**
 * The elements as they are seen: each copy with the parts of its component, and each color and each text that follows a saved one has its value,
 * and still says what it follows. An element keeps its object while nothing it follows changes, and
 * a file where nothing follows anything is given back as it is.
 */
export function resolveDesign(file: Elements): Elements {
  const known = resolvedFiles.get(file);
  if (known !== undefined) return known;
  // A copy takes the colors of the frame that it is in, not of the one that its component is in.
  const elements = expandDesignCopies(file);
  let next: Map<string, DesignElement> | null = null;
  for (const [id, element] of elements) {
    const ids = designLinksOf(element);
    if (ids.length === 0) continue;
    const saved = ids.map((each) => elements.get(each));
    if (saved.every((each) => each === undefined)) continue;
    const mode = designColorMode(elements, id);
    const before = resolved.get(element);
    const isSame =
      before !== undefined &&
      before.mode === mode &&
      before.saved.every((each, index) => each === saved[index]);
    const now = isSame
      ? before.element
      : { ...element, props: resolvedProps(element, elements, mode) };
    if (!isSame) {
      const last = { mode, saved, element: now };
      resolved.set(element, last);
      seenAs.set(now, last);
    }
    next ??= new Map(elements);
    next.set(id, now);
  }
  const all = next ?? elements;
  resolvedFiles.set(file, all);
  // What is already as it is seen may be read again, by whoever only has that.
  resolvedFiles.set(all, all);
  return all;
}

/**
 * The saved colors that an element from `resolveDesign` follows, and the way its frame shows them.
 * Null for one that follows none.
 */
export function followedColors(
  element: DesignElement,
): { readonly mode: DesignColorMode; readonly colors: ReadonlyArray<DesignElement> } | null {
  const seen = seenAs.get(element);
  const colors = seen?.saved.flatMap((each) => (each?.type === "color" ? [each] : [])) ?? [];
  return seen === undefined || colors.length === 0 ? null : { mode: seen.mode, colors };
}

/**
 * `props` without what they follow, for a file that does not have it. `isKnown` says what stays. The
 * props are those `resolveDesign` gives, so what is left says how the element is seen.
 */
export function unlinkedDesignProps(
  props: DesignProps,
  isKnown: (id: string) => boolean = () => false,
): DesignProps {
  const without = (value: Json): Json => {
    if (!isSettings(value)) return value;
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, inside]) =>
        key === "colorId" && !(typeof inside === "string" && isKnown(inside))
          ? []
          : [[key, without(inside)]],
      ),
    );
  };
  const { textStyle, ...rest } = props;
  return {
    ...rest,
    ...Object.fromEntries(
      LISTS.flatMap((list) => {
        const value = props[list];
        return value === undefined ? [] : [[list, without(value)]];
      }),
    ),
    ...(typeof textStyle === "string" && isKnown(textStyle) && { textStyle }),
  };
}

/** The id of a part of a copy as one that an element of a file may have: always the same one. */
function plainId(id: string): DesignElementId {
  if (readCopyPart(id) === null) return DesignElementId.make(id);
  let [one, two] = [0xdeadbeef, 0x41c6ce57];
  for (let at = 0; at < id.length; at++) {
    const code = id.charCodeAt(at);
    one = Math.imul(one ^ code, 2654435761);
    two = Math.imul(two ^ code, 1597334677);
  }
  return DesignElementId.make(`part-${(one >>> 0).toString(36)}-${(two >>> 0).toString(36)}`);
}

/**
 * A drawing alone, for an app that does not know what is saved for the whole file. Every element has
 * the version of the file: one that follows a color changes with it, and an app that sees the version
 * it already has keeps what it has.
 */
export function drawnDesign(elements: Elements, revision: number): ReadonlyArray<DesignElement> {
  const seen = resolveDesign(elements);
  const onPages = new Map<string, boolean>();
  const isOnPage = ({ id, parentId }: DesignElement): boolean => {
    const known = onPages.get(id);
    if (known !== undefined) return known;
    const parent = parentId === null ? undefined : seen.get(parentId);
    const isThere = parentId === null || (parent !== undefined && isOnPage(parent));
    onPages.set(id, isThere);
    return isThere;
  };
  return [...seen.values()].filter(isOnPage).map((element) => ({
    ...element,
    props: withLineEnds(element, plainId),
    id: plainId(element.id),
    parentId: element.parentId && plainId(element.parentId),
    version: revision,
  }));
}
