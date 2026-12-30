/**
 * An element's settings as a bot reads and writes them: the stored ones, with short forms for the
 * common cases (one plain color, one text, one line, equal corners). What a short form cannot say
 * exactly is shown as it is stored.
 */
import {
  DESIGN_ELEMENT_PROPS,
  DESIGN_LIMITS,
  type DesignElement,
  type DesignElementType,
  type DesignProps,
} from "@yunoo/contracts";
import { isAttachedLine } from "@yunoo/shared/designArrows";
import { isDesignElementType, patchDesignProps } from "@yunoo/shared/designElement";
import { DESIGN_FONTS, designFontNamed } from "@yunoo/shared/designFonts";
import { DESIGN_NOTE_COLORS, isDesignNote, NEW_DESIGN_NOTE } from "@yunoo/shared/designNotes";
import {
  designPathBounds,
  designPathFromSvg,
  fittedDesignPath,
  mapDesignPath,
  readDesignPath,
  writeDesignPath,
} from "@yunoo/shared/designPath";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { isObject, type Json, type JsonObject } from "./json.ts";
import { type SavedStyles, withColorNames, withColorValues, withTextStyle } from "./savedStyles.ts";

const only = (entry: JsonObject, keys: ReadonlyArray<string>) =>
  Object.keys(entry).every((key) => keys.includes(key));

/** The one entry of a list, when it says nothing more than `keys`. */
const single = (list: Json | undefined, keys: ReadonlyArray<string>) => {
  if (!isObject(list)) return undefined;
  const entries = Object.values(list);
  const entry = entries[0];
  return entries.length === 1 && isObject(entry) && only(entry, ["order", ...keys])
    ? entry
    : undefined;
};

const CORNERS = ["topLeft", "topRight", "bottomRight", "bottomLeft"] as const;

const withoutFontFile = ({ fontFile: _, ...rest }: DesignProps): DesignProps => rest;

/** The lists where a color may follow a saved one. */
const COLORED = ["fills", "strokes", "effects", "runs"];

export const toBotSettings = (props: DesignProps, styles: SavedStyles): DesignProps => {
  const named: Record<string, Json> = { ...withoutFontFile(props) };
  for (const list of COLORED) {
    if (named[list] !== undefined) named[list] = withColorNames(named[list], styles);
  }
  // Out of the library, a style has no name left: the text says how it is written.
  if (typeof named.textStyle === "string") {
    const label = styles.labelOf(named.textStyle);
    if (label === undefined) delete named.textStyle;
    else named.textStyle = label;
  }
  const { fills, strokes, runs: written, corners, part: _part, ...rest } = named;
  const runs = isObject(written)
    ? Object.fromEntries(
        Object.entries(written).map(([id, run]) => [
          id,
          isObject(run) ? withoutFontFile(run) : run,
        ]),
      )
    : written;
  const fill = single(fills, ["kind", "color"]);
  const stroke = single(strokes, ["color", "width"]);
  const run = single(runs, ["text"]);
  const radius = isObject(corners) ? corners.topLeft : undefined;
  return {
    ...rest,
    ...(fill?.kind === "solid"
      ? { fill: fill.color! }
      : fills === undefined
        ? undefined
        : { fills }),
    ...(stroke !== undefined
      ? { stroke: { color: stroke.color!, width: stroke.width! } }
      : strokes === undefined
        ? undefined
        : { strokes }),
    ...(run !== undefined ? { text: run.text! } : runs === undefined ? undefined : { runs }),
    ...(isObject(corners) &&
    radius !== undefined &&
    CORNERS.every((corner) => corners[corner] === radius) &&
    only(corners, CORNERS)
      ? { radius }
      : corners === undefined
        ? undefined
        : { corners }),
  };
};

/** Every entry goes, and one takes their place. The only one there keeps its id. */
const replaced = (
  list: Json | undefined,
  keys: ReadonlyArray<string>,
  entry: JsonObject | null,
) => {
  const before = isObject(list) ? Object.keys(list) : [];
  const gone = Object.fromEntries(before.map((id) => [id, null]));
  if (entry === null) return gone;
  if (before.length === 1 && single(list, keys) !== undefined) return { [before[0]!]: entry };
  let id = "main";
  while (before.includes(id)) id += "-2";
  return { ...gone, [id]: { order: "a0", ...entry } };
};

/** Short form, stored setting, and what one becomes in the other. */
const SHORT_FORMS: Readonly<
  Record<
    string,
    { readonly stored: string; readonly toStored: (value: Json, now: Json | undefined) => Json }
  >
> = {
  fill: {
    stored: "fills",
    toStored: (color, now) =>
      replaced(now, ["kind", "color", "colorId"], color === null ? null : { kind: "solid", color }),
  },
  stroke: {
    stored: "strokes",
    toStored: (stroke, now) =>
      replaced(now, ["color", "colorId", "width"], isObject(stroke) ? stroke : null),
  },
  text: {
    stored: "runs",
    toStored: (text, now) => replaced(now, ["text"], text === null ? null : { text }),
  },
  radius: {
    stored: "corners",
    toStored: (radius) =>
      radius === null ? null : Object.fromEntries(CORNERS.map((corner) => [corner, radius])),
  },
};
const shortFormOf = (stored: string) =>
  Object.keys(SHORT_FORMS).find((short) => SHORT_FORMS[short]!.stored === stored);

const settingsOf = (type: DesignElementType) =>
  Object.keys(DESIGN_ELEMENT_PROPS[type].fields).flatMap((setting) => {
    if (["locked", "fontFile", "part"].includes(setting)) return [];
    const short = shortFormOf(setting);
    return short === undefined ? [setting] : [`${short} (or ${setting})`];
  });

/** The fonts a bot may choose from. */
export const FONT_NAMES = DESIGN_FONTS.map(({ name }) => name).join(", ");

/** Every value given for `key`, at any depth. */
const valuesOf = (key: string, value: Json | undefined): ReadonlyArray<Json> =>
  isObject(value)
    ? Object.entries(value).flatMap(([name, inside]) =>
        name === key && inside !== null ? [inside] : valuesOf(key, inside),
      )
    : [];

/** What says a font for a whole text, and for each of its parts. */
const fontLevels = (props: DesignProps): ReadonlyArray<JsonObject> => [
  props,
  ...(isObject(props.runs) ? Object.values(props.runs).filter(isObject) : []),
];
/** The fonts a text names that are not there. */
export const missingFonts = (props: DesignProps): ReadonlyArray<string> =>
  fontLevels(props).flatMap(({ fontFamily, fontFile }) =>
    typeof fontFamily === "string" &&
    !isObject(fontFile) &&
    designFontNamed(fontFamily) === undefined
      ? [fontFamily]
      : [],
  );

/** The fonts the user imported that elements use, by name: a bot may write with them too. */
export type ImportedFonts = ReadonlyMap<string, { readonly name: string; readonly file: Json }>;
const nameKey = (name: string) => name.trim().toLowerCase();
export const importedFontsIn = (elements: ReadonlyArray<DesignElement>): ImportedFonts =>
  new Map(
    elements.flatMap(({ props }) =>
      fontLevels(props).flatMap(({ fontFamily, fontFile }) =>
        typeof fontFamily === "string" && isObject(fontFile)
          ? [[nameKey(fontFamily), { name: fontFamily, file: fontFile }] as const]
          : [],
      ),
    ),
  );

/**
 * `patch` with the file of the font it names, for the whole text or for one part, or undefined when
 * there is no such font. What is named already stays as it is.
 */
const withFontFile = (
  current: JsonObject,
  patch: JsonObject,
  imported: ImportedFonts,
): JsonObject | undefined => {
  const { fontFamily: name } = patch;
  if (name === undefined || name === current.fontFamily) return patch;
  const none = current.fontFile === undefined ? {} : { fontFile: null };
  if (name === null) return { ...patch, ...none };
  if (typeof name !== "string") return undefined;
  const font = imported.get(nameKey(name));
  if (font !== undefined) return { ...patch, fontFamily: font.name, fontFile: font.file };
  return designFontNamed(name) === undefined ? undefined : { ...patch, ...none };
};

/** The files its elements already use: the only ones a bot may name. */
export const assetsIn = (elements: ReadonlyArray<DesignElement>): ReadonlySet<Json> =>
  new Set(elements.flatMap(({ props }) => valuesOf("asset", props)));

/**
 * `settings` with the kept file of each `attachment` they name in its place: on an image, or on a
 * fill of kind "image".
 */
export const withAttachments = Effect.fnUntraced(function* <E, R>(
  settings: DesignProps,
  keep: (attachment: string) => Effect.Effect<string, E, R>,
): Effect.fn.Return<DesignProps, E, R> {
  const next: Record<string, Json> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (key === "attachment" && typeof value === "string") next.asset = yield* keep(value);
    else next[key] = isObject(value) ? yield* withAttachments(value, keep) : value;
  }
  return next;
});

const numberOr = <Other>(value: Json | undefined, other: Other) =>
  typeof value === "number" ? value : other;

/**
 * What a path gets besides what the bot names. Any path of SVG becomes one of ours, in the box its
 * curves cover, unless the bot gives a size. A new size alone draws the curves larger or smaller.
 */
const pathSettings = (
  current: DesignProps,
  settings: DesignProps,
): Result.Result<DesignProps, string> => {
  const isSized = settings.width !== undefined || settings.height !== undefined;
  if (typeof settings.data === "string") {
    const path = designPathFromSvg(settings.data);
    const bounds = path && designPathBounds(path);
    if (path === null || bounds === null) {
      return Result.fail(
        `data: expected the d of an SVG path, as "M0 0L24 0L12 20Z", with at most ${DESIGN_LIMITS.pathPoints} points.`,
      );
    }
    if (isSized) {
      return Result.succeed({
        width: Math.max(0, bounds.x + bounds.width),
        height: Math.max(0, bounds.y + bounds.height),
        ...settings,
        data: writeDesignPath(path),
      });
    }
    const now = { ...current, ...settings };
    return Result.succeed({
      ...settings,
      ...fittedDesignPath(path, {
        x: numberOr(now.x, 0),
        y: numberOr(now.y, 0),
        width: numberOr(now.width, undefined),
        height: numberOr(now.height, undefined),
        rotation: numberOr(now.rotation, undefined),
      }),
    });
  }
  if (!isSized || settings.data !== undefined || typeof current.data !== "string") {
    return Result.succeed(settings);
  }
  const path = readDesignPath(current.data);
  const scale = (side: "width" | "height") => {
    const [was, is] = [numberOr(current[side], 0), numberOr(settings[side], 0)];
    return was > 0 && is > 0 ? is / was : 1;
  };
  const [across, down] = [scale("width"), scale("height")];
  return Result.succeed(
    path === null
      ? settings
      : {
          ...settings,
          data: writeDesignPath(
            mapDesignPath(path, ({ x, y }) => ({ x: x * across, y: y * down })),
          ),
        },
  );
};

const NOTE_COLORS: Readonly<Record<string, string>> = DESIGN_NOTE_COLORS;

/** What a text gets besides what the bot names when it is a note, or becomes one. */
const noteSettings = (
  current: DesignProps,
  settings: DesignProps,
): Result.Result<DesignProps, string> => {
  const { note = current.note, grow = "height" } = settings;
  if (note === undefined || note === null) return Result.succeed(settings);
  if (grow !== "height") return Result.fail("grow: a note is always as tall as its words.");
  if (settings.note === undefined) return Result.succeed(settings);
  const color = typeof note === "string" ? (NOTE_COLORS[note.trim().toLowerCase()] ?? note) : "";
  if (!/^#[0-9a-f]{6}$/i.test(color)) {
    return Result.fail(
      `note: expected ${Object.keys(NOTE_COLORS).join(", ")} or a color as "#f6d978".`,
    );
  }
  if (isDesignNote({ type: "text", props: current })) {
    return Result.succeed({ ...settings, note: color });
  }
  const has = (setting: string) =>
    (settings[setting] ?? current[setting]) !== undefined && settings[setting] !== null;
  const isInked = has("fill") || has("fills");
  const defaults = Object.entries(NEW_DESIGN_NOTE).filter(([setting]) => !has(setting));
  return Result.succeed({
    ...Object.fromEntries(defaults),
    ...(!isInked && { fill: INK }),
    ...settings,
    note: color,
    grow: "height",
  });
};
/** Read on every color of note. */
const INK = "#171717";

/** `SchemaError(Expected number\n  at ["x"])` as `x: expected number`. */
const readable = (failure: string) => {
  const inside = /^SchemaError\(([\s\S]*)\)$/.exec(failure)?.[1];
  if (inside === undefined) return failure;
  const lines = inside.split(/\n(?! {2}at )/).map((issue) => {
    const [what = "", at = ""] = issue.split("\n  at ");
    const path = [...at.matchAll(/\["([^"]*)"\]/g)].map(([, key]) => key).join(".");
    const expected = what.charAt(0).toLowerCase() + what.slice(1);
    return path === "" ? expected : `${path}: ${expected}`;
  });
  return `${[...new Set(lines)].slice(0, 5).join("; ")}.`;
};

/**
 * The stored form of what a bot sets on an element, checked as the server will check it, or why it
 * is refused, in words the bot can act on.
 */
export const fromBotSettings = (
  type: string,
  current: DesignProps,
  settings: DesignProps,
  assets: ReadonlySet<Json>,
  imported: ImportedFonts,
  styles: SavedStyles,
): Result.Result<DesignProps, string> => {
  if (!isDesignElementType(type)) {
    return Result.fail(
      `"${type}" is not a type of element. The types are ${Object.keys(DESIGN_ELEMENT_PROPS).join(", ")}.`,
    );
  }
  const all = `A ${type} takes: ${settingsOf(type).join(", ")}.`;
  if (Object.hasOwn(settings, "locked")) {
    return Result.fail("locked: only the user locks and unlocks an element.");
  }
  const drawn =
    type === "path"
      ? pathSettings(current, settings)
      : type === "text"
        ? noteSettings(current, settings)
        : Result.succeed(settings);
  if (Result.isFailure(drawn)) return drawn;
  let patch: Record<string, Json> = {};
  for (const [setting, value] of Object.entries(drawn.success)) {
    const short = Object.hasOwn(SHORT_FORMS, setting) ? SHORT_FORMS[setting]! : undefined;
    if (short === undefined) {
      patch[setting] = value;
      continue;
    }
    if (!Object.hasOwn(DESIGN_ELEMENT_PROPS[type].fields, short.stored)) {
      return Result.fail(`"${setting}" is not a setting of a ${type}. ${all}`);
    }
    if (Object.hasOwn(settings, short.stored)) {
      return Result.fail(`Give ${setting} or ${short.stored}, not both.`);
    }
    if (setting === "stroke" && value !== null && !isObject(value)) {
      return Result.fail('stroke: expected {"color": "#1a2b3c", "width": 1}, or null for none.');
    }
    patch[short.stored] = short.toStored(value, current[short.stored]);
  }
  // Without a stroke, nothing of an arrow shows.
  if (isAttachedLine({ type, props: patch }) && (patch.strokes ?? current.strokes) === undefined) {
    patch.strokes = { main: { order: "a0", color: INK, width: 2 } };
  }
  if (fontLevels(patch).some((level) => Object.hasOwn(level, "fontFile"))) {
    return Result.fail("fontFile: name the font as fontFamily, and nothing more.");
  }
  if (type === "text" || type === "text-style") {
    const runsNow = isObject(current.runs) ? current.runs : {};
    const whole = withFontFile(current, patch, imported);
    const next: Record<string, Json> = { ...whole };
    let isKnown = whole !== undefined;
    if (isObject(patch.runs)) {
      const runs: Record<string, Json> = {};
      for (const [id, run] of Object.entries(patch.runs)) {
        const now = Object.hasOwn(runsNow, id) ? runsNow[id] : undefined;
        const written = isObject(run) ? withFontFile(isObject(now) ? now : {}, run, imported) : run;
        if (written === undefined) isKnown = false;
        else runs[id] = written;
      }
      next.runs = runs;
    }
    if (!isKnown) {
      const others = [...imported.values()].map(({ name }) => name);
      return Result.fail(`fontFamily: expected one of ${[FONT_NAMES, ...others].join(", ")}.`);
    }
    patch = next;
  }
  for (const list of COLORED) {
    const value = patch[list];
    if (value === undefined) continue;
    const valued = withColorValues(value, styles);
    if (Result.isSuccess(valued)) patch[list] = valued.success;
    if (
      Result.isFailure(valued) ||
      valuesOf("color", valued.success).some((color) => typeof color !== "string")
    ) {
      const labels = styles.labels("color").slice(0, 20);
      return Result.fail(
        `${settings.fill === undefined ? "color" : "fill"}: expected a color, as "#1a2b3c", or "#1a2b3c80" to see through it${labels.length === 0 ? "" : `, or a saved one: ${labels.join(", ")}`}.`,
      );
    }
  }
  if (type === "text") {
    const styled = withTextStyle(current, patch, styles);
    if (Result.isFailure(styled)) return styled;
    patch = { ...styled.success };
  }
  if (valuesOf("asset", patch).some((asset) => !assets.has(asset))) {
    return Result.fail(
      "asset: only an image already in this file can be used. To add one, name a file attached to this conversation as attachment instead. If there is none, ask the user to attach it.",
    );
  }
  const checked = patchDesignProps(type, current, patch);
  if (Result.isSuccess(checked)) return Result.succeed(patch);
  const why = readable(checked.failure);
  return Result.fail(`${why.length > 400 ? `${why.slice(0, 400)}…` : why} ${all}`);
};
