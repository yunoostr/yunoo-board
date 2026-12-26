// @effect-diagnostics nodeBuiltinImport:off
import * as NodeUtil from "node:util";

import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Logger from "effect/Logger";
import * as Redactable from "effect/Redactable";
import * as References from "effect/References";

import { redactCauseCredentials } from "./observability.ts";

/** Deeper, an object is masked as the text a console would print of it. */
const MASKED_DEPTH = 8;

const UNREADABLE = "[unreadable]";

/** `value` as it is when it holds nothing to withhold. One that cannot be read says only that. */
function masked(value: unknown, text: (text: string) => string, depth = 0): unknown {
  if (typeof value === "string") return text(value);
  if (typeof value !== "object" || value === null) return value;
  try {
    return maskedObject(value, text, depth);
  } catch {
    return UNREADABLE;
  }
}

/** A field, read through its accessor when it has one: that is code of its own, and can fail. */
const fieldOf = (value: object, name: string): unknown => {
  try {
    return Reflect.get(value, name);
  } catch {
    return UNREADABLE;
  }
};

const hasOwnJson = (value: object): value is { readonly toJSON: () => unknown } =>
  "toJSON" in value && typeof value.toJSON === "function";

/** Null when it cannot be sent, such as one that holds itself. */
const sentOf = (value: object) => {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return null;
  }
};

const shownOf = (value: object) =>
  Cause.isCause(value)
    ? Cause.pretty(value)
    : NodeUtil.inspect(value, {
        depth: MASKED_DEPTH,
        maxArrayLength: null,
        maxStringLength: null,
      });

function maskedObject(value: object, text: (text: string) => string, depth: number): unknown {
  if (Redactable.isRedactable(value) || ArrayBuffer.isView(value)) return value;
  // What it says once sent can be in none of its fields.
  if (hasOwnJson(value)) {
    const sent = sentOf(value);
    if (sent === null) return text(shownOf(value));
    const clean = text(sent);
    if (clean !== sent) return clean;
  }
  if (Array.isArray(value) && depth < MASKED_DEPTH) {
    const next = value.map((each) => masked(each, text, depth + 1));
    return next.some((each, at) => each !== value[at]) ? next : value;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if ((prototype === Object.prototype || prototype === null) && depth < MASKED_DEPTH) {
    let changed = false;
    const next = Object.keys(value).map((name) => {
      const each = fieldOf(value, name);
      const field = [text(name), masked(each, text, depth + 1)] as const;
      changed ||= each === UNREADABLE || field[0] !== name || field[1] !== each;
      return field;
    });
    return changed ? Object.fromEntries(next) : value;
  }
  const shown = shownOf(value);
  const clean = text(shown);
  return clean === shown ? value : clean;
}

/** Withholds secrets in the message, the annotations and the cause of a line. */
export const withholding =
  (text: (text: string) => string) =>
  <Output>(logger: Logger.Logger<unknown, Output>) =>
    Logger.make<unknown, Output>((options) => {
      const annotations = options.fiber.getRef(References.CurrentLogAnnotations);
      const clean = masked(annotations, text) as typeof annotations;
      const fiber: typeof options.fiber =
        clean === annotations
          ? options.fiber
          : Object.create(options.fiber, {
              context: {
                value: Context.add(options.fiber.context, References.CurrentLogAnnotations, clean),
              },
            });
      return logger.log({
        ...options,
        fiber,
        message: masked(options.message, text),
        cause: redactCauseCredentials(options.cause, text),
      });
    });
