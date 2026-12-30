/**
 * The saved colors and text styles of a file, which a bot names instead of writing their values:
 * `fill: "Clay"`, `textStyle: "Title"`. It reads them back the same way.
 */
import type { DesignElement, DesignProps } from "@yunoo/contracts";
import { DESIGN_LIBRARY, savedColorIn, textStyleSettings } from "@yunoo/shared/designLibrary";
import * as Result from "effect/Result";

import { isObject, type Json } from "./json.ts";

type Saved = Pick<DesignElement, "id" | "type" | "props">;
export interface SavedStyles {
  /** What a bot calls it: its name, or its id where another one has that name. */
  readonly labelOf: (id: string) => string | undefined;
  readonly find: (type: string, called: string) => Saved | undefined;
  readonly labels: (type: string) => ReadonlyArray<string>;
}

const keyOf = (name: string) => name.trim().toLowerCase();

/** Those that the library lists. What was deleted from it is no longer offered. */
export const savedStylesIn = (elements: ReadonlyArray<Saved>): SavedStyles => {
  const names = new Map<string, Saved | null>();
  const nameOf = ({ type, props }: Saved) =>
    typeof props.name === "string" && props.name.trim() !== ""
      ? `${type}:${keyOf(props.name)}`
      : undefined;
  for (const element of elements) {
    const name = nameOf(element);
    if (name !== undefined) names.set(name, names.has(name) ? null : element);
  }
  const byId = new Map<string, Saved>(elements.map((element) => [element.id, element]));
  const labelOf = (id: string) => {
    const element = byId.get(id);
    if (element === undefined) return undefined;
    // Read as a color, a name that looks like one would be that color.
    const isPlain = names.get(nameOf(element) ?? "") === element && !isHex(element.props.name);
    return isPlain ? String(element.props.name) : id;
  };
  return {
    labelOf,
    find: (type, called) => {
      const named = names.get(`${type}:${keyOf(called)}`);
      if (named !== undefined && named !== null) return named;
      const element = byId.get(called);
      return element?.type === type ? element : undefined;
    },
    labels: (type) =>
      elements.flatMap((element) => (element.type === type ? [labelOf(element.id)!] : [])),
  };
};
export const savedIn = (elements: ReadonlyArray<DesignElement>): ReadonlyArray<Saved> =>
  elements.filter(({ parentId }) => parentId === DESIGN_LIBRARY);

const HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const isHex = (value: Json | undefined) => typeof value === "string" && HEX.test(value);

/** Settings with the name of each saved color in place of its value. */
export const withColorNames = (value: Json, styles: SavedStyles): Json => {
  if (!isObject(value)) return value;
  const { colorId, ...rest } = value;
  const inside = Object.fromEntries(
    Object.entries(rest).map(([key, each]) => [key, withColorNames(each, styles)]),
  );
  const label = typeof colorId === "string" ? styles.labelOf(colorId) : undefined;
  if (label === undefined) return inside;
  // Seen through, it is more than its name.
  const isWhole = typeof value.color === "string" && value.color.length === 7;
  return isWhole ? { ...inside, color: label } : { ...inside, colorId: colorId! };
};

/** Settings with the value of each color, and which saved one it follows, or the name nobody knows. */
export const withColorValues = (value: Json, styles: SavedStyles): Result.Result<Json, string> => {
  if (!isObject(value)) return Result.succeed(value);
  const next: Record<string, Json> = {};
  for (const [key, each] of Object.entries(value)) {
    if (key !== "color" || typeof each !== "string" || isHex(each)) {
      const inside = withColorValues(each, styles);
      if (Result.isFailure(inside)) return inside;
      next[key] = inside.success;
      continue;
    }
    const saved = styles.find("color", each);
    if (saved === undefined) return Result.fail(each);
    next.color = savedColorIn(saved, "light");
    next.colorId = saved.id;
  }
  return Result.succeed(next);
};

/**
 * What a change of a text does to the style it follows. `current` is the text as it is seen, so one
 * that stops following it, or says one thing of it otherwise, keeps the rest of its look.
 */
export const withTextStyle = (
  current: DesignProps,
  patch: DesignProps,
  styles: SavedStyles,
): Result.Result<DesignProps, string> => {
  const own = Object.keys(textStyleSettings({})).filter((key) => key in patch);
  const { textStyle } = patch;
  if (textStyle === undefined || textStyle === null) {
    const isLeaving = textStyle === null || own.length > 0;
    return Result.succeed(
      isLeaving && typeof current.textStyle === "string"
        ? { ...textStyleSettings(current), ...patch, textStyle: null }
        : patch,
    );
  }
  const style = typeof textStyle === "string" ? styles.find("text-style", textStyle) : undefined;
  if (style === undefined) {
    const labels = styles.labels("text-style").slice(0, 20);
    return Result.fail(
      labels.length === 0
        ? "textStyle: this file has no saved text style."
        : `textStyle: expected one of ${labels.join(", ")}.`,
    );
  }
  if (own.length > 0) {
    return Result.fail(
      `${own.join(", ")}: the text style says it. Give textStyle alone, or null to leave the style.`,
    );
  }
  return Result.succeed({ ...textStyleSettings(style.props), ...patch, textStyle: style.id });
};
