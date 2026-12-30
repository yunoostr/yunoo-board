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
import { isDesignElementType, patchDesignProps } from "@yunoo/shared/designElement";
import { DESIGN_FONTS, designFontNamed } from "@yunoo/shared/designFonts";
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

type Json = DesignProps[string];
type JsonObject = { readonly [key: string]: Json };

export const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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

export const toBotSettings = (props: DesignProps): DesignProps => {
  const { fills, strokes, runs, corners, ...rest } = props;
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
      replaced(now, ["kind", "color"], color === null ? null : { kind: "solid", color }),
  },
  stroke: {
    stored: "strokes",
    toStored: (stroke, now) => replaced(now, ["color", "width"], isObject(stroke) ? stroke : null),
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
    if (setting === "locked") return [];
    const short = shortFormOf(setting);
    return short === undefined ? [setting] : [`${short} (or ${setting})`];
  });

/** The fonts a bot may choose from. */
export const FONT_NAMES = DESIGN_FONTS.map(({ name }) => name).join(", ");

const COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Every value given for `key`, at any depth. */
export const valuesOf = (key: string, value: Json | undefined): ReadonlyArray<Json> =>
  isObject(value)
    ? Object.entries(value).flatMap(([name, inside]) =>
        name === key && inside !== null ? [inside] : valuesOf(key, inside),
      )
    : [];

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
  const drawn = type === "path" ? pathSettings(current, settings) : Result.succeed(settings);
  if (Result.isFailure(drawn)) return drawn;
  const patch: Record<string, Json> = {};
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
  // One the element already names may stay in a part that is written again.
  const named = new Set(valuesOf("fontFamily", current));
  for (const font of valuesOf("fontFamily", patch)) {
    if (typeof font !== "string" || (designFontNamed(font) === undefined && !named.has(font))) {
      return Result.fail(`fontFamily: expected one of ${FONT_NAMES}.`);
    }
  }
  if (valuesOf("color", patch).some((color) => typeof color !== "string" || !COLOR.test(color))) {
    return Result.fail(
      `${settings.fill === undefined ? "color" : "fill"}: expected a color, as "#1a2b3c", or "#1a2b3c80" to see through it.`,
    );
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
