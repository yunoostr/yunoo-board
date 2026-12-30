/**
 * What a change does to an element of a design file, worked out the same way by the client, which
 * shows it at once, and by the server, which decides.
 */
import {
  DESIGN_ELEMENT_PROPS,
  DESIGN_LIMITS,
  type DesignElementType,
  type DesignProps,
} from "@yunoo/contracts";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { readDesignPath } from "./designPath.ts";

type Json = DesignProps[string];
type JsonObject = { readonly [key: string]: Json };

const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isDesignElementType = (type: string): type is DesignElementType =>
  Object.hasOwn(DESIGN_ELEMENT_PROPS, type);

const CONTAINERS: ReadonlyArray<string> = [
  "page",
  "frame",
  "group",
  "combination",
  "mask",
] satisfies ReadonlyArray<DesignElementType>;
/** Whether an element of this type can hold others. One of an unknown type takes no new one. */
export const holdsDesignElements = (type: string): boolean => CONTAINERS.includes(type);

/** What has an inside that can be combined with another one. */
const COMBINED: ReadonlyArray<string> = [
  "rectangle",
  "ellipse",
  "polygon",
  "star",
  "path",
  "combination",
] satisfies ReadonlyArray<DesignElementType>;
export const isCombinable = (type: string): boolean => COMBINED.includes(type);
/** Why an element of the type `holder` does not take one of `type`. Null when it does. */
export const designHoldProblem = (holder: string, type: string): string | null => {
  if (!holdsDesignElements(holder)) return `A ${holder} cannot hold other elements.`;
  return holder !== "combination" || isCombinable(type)
    ? null
    : `A combination only holds shapes: ${COMBINED.join(", ")}.`;
};
export const canHoldDesign = (holder: string, type: string): boolean =>
  designHoldProblem(holder, type) === null;

/** What is where the elements it holds are, and goes with them: its own box says what it turns around. */
export const isDesignGroup = (type: string): boolean =>
  type === "group" || type === "combination" || type === "mask";

/**
 * JSON Merge Patch (RFC 7396): `null` removes a setting, an object changes only the fields it
 * names, anything else replaces. What the patch does not name stays, known here or not.
 */
export const mergeDesignProps = (props: DesignProps, patch: DesignProps): DesignProps => {
  const merged: Record<string, Json> = { ...props };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete merged[key];
    else if (isObject(value)) {
      const before = Object.hasOwn(props, key) ? props[key] : undefined;
      merged[key] = mergeDesignProps(isObject(before) ? before : {}, value);
    } else merged[key] = value;
  }
  return merged;
};

/** The settings that are maps of entries, checked one entry at a time. */
const ENTRIES = ["fills", "strokes", "effects", "runs", "overrides"];

const decoders = new Map(
  Object.entries(DESIGN_ELEMENT_PROPS).map(([type, schema]) => [
    type,
    Schema.decodeUnknownResult(schema as Schema.Codec<object, object>),
  ]),
);

/** The first setting of `patch` that a value made of known settings only does not have. */
const unknownSetting = (patch: JsonObject, known: object, path: string): string | null => {
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) continue;
    const at = path === "" ? key : `${path}.${key}`;
    const found = Object.hasOwn(known, key) ? (known as JsonObject)[key] : undefined;
    if (found === undefined) return at;
    if (isObject(value) && isObject(found)) {
      const inside = unknownSetting(value, found, at);
      if (inside !== null) return inside;
    }
  }
  return null;
};

/**
 * The entries of `patch`, where another color that does not say what it follows follows nothing. The
 * color it had would be drawn otherwise, whoever changes it and however old their app is.
 */
const withoutStaleLinks = (entries: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.entries(entries).map(([key, value]) => [
      key,
      isObject(value)
        ? {
            ...withoutStaleLinks(value),
            ...("color" in value && !("colorId" in value) && { colorId: null }),
          }
        : value,
    ]),
  );

/**
 * The settings after `asked`, or why it is refused. Only what it changes is checked: what is
 * stored may come from a newer version, and stays as it is. `isKept` is for settings that the file
 * had before: a path that cannot be read comes back with the rest of its version.
 */
export const patchDesignProps = (
  type: string,
  props: DesignProps,
  asked: DesignProps,
  isKept = false,
): Result.Result<DesignProps, string> => {
  const decode = decoders.get(type);
  if (decode === undefined) return Result.fail(`This version cannot change a "${type}".`);
  const patch = isKept
    ? asked
    : Object.fromEntries(
        Object.entries(asked).map(([key, value]) => [
          key,
          ENTRIES.includes(key) && isObject(value) ? withoutStaleLinks(value) : value,
        ]),
      );
  const merged = mergeDesignProps(props, patch);
  const changed: Record<string, Json> = {};
  for (const key of Object.keys(patch)) {
    if (!Object.hasOwn(merged, key)) continue;
    const value = merged[key]!;
    const entries = patch[key];
    changed[key] =
      ENTRIES.includes(key) && isObject(value) && isObject(entries)
        ? Struct.pick(
            value,
            Object.keys(entries).filter((id) => Object.hasOwn(value, id)),
          )
        : value;
  }
  const known = decode(changed);
  if (Result.isFailure(known)) return Result.fail(String(known.failure));
  if (
    !isKept &&
    type === "path" &&
    typeof changed.data === "string" &&
    readDesignPath(changed.data) === null
  ) {
    return Result.fail(
      `"data" is not a path of at most ${DESIGN_LIMITS.pathPoints} points, as "M0,0L24,0L12,20Z".`,
    );
  }
  const unknown = unknownSetting(patch, known.success, "");
  return unknown === null
    ? Result.succeed(merged)
    : Result.fail(`"${unknown}" is not a setting of a ${type}.`);
};
