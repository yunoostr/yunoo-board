// @effect-diagnostics nodeBuiltinImport:off
import * as NodeUtil from "node:util";

import * as HostProcess from "@yunoo/shared/HostProcess";
import * as SharedObservability from "@yunoo/shared/observability";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redactable from "effect/Redactable";
import * as References from "effect/References";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import * as OtlpLogger from "effect/observability/OtlpLogger";

import * as ServerConfig from "./config.ts";
import * as LogMask from "./observability/LogMask.ts";
import * as OtlpExportFailures from "./observability/OtlpExportFailures.ts";

// HTTP errors logged with --log-ws-events carry the request URL and its connection ticket.
const redactingCredentials = <Output>(logger: Logger.Logger<unknown, Output>) =>
  Logger.make<unknown, Output>((options) =>
    logger.log({ ...options, cause: SharedObservability.redactCauseCredentials(options.cause) }),
  );

// consolePretty collapses Cause fields via util.inspect; render them with Cause.pretty like standalone arguments.
const consolePretty = (): Logger.Logger<unknown, void> => {
  const pretty = redactingCredentials(Logger.consolePretty());
  return Logger.make((options) =>
    pretty.log({
      ...options,
      message: Array.isArray(options.message)
        ? options.message.map(prettyCauseFields)
        : prettyCauseFields(options.message),
    }),
  );
};

function prettyCauseFields(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  // A message with its own redaction hook already decides how it prints.
  if (Redactable.isRedactable(value)) return value;
  // Copy descriptors to preserve symbols without invoking getters.
  const descriptors = Object.getOwnPropertyDescriptors(value);
  let changed = false;
  for (const descriptor of Object.values(descriptors)) {
    if ("value" in descriptor && Cause.isCause(descriptor.value)) {
      descriptor.value = Cause.pretty(descriptor.value);
      changed = true;
    }
  }
  return changed ? Object.create(prototype, descriptors) : value;
}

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

function maskedObject(value: object, text: (text: string) => string, depth: number): unknown {
  if (Redactable.isRedactable(value) || ArrayBuffer.isView(value)) return value;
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
  const shown = Cause.isCause(value)
    ? Cause.pretty(value)
    : NodeUtil.inspect(value, {
        depth: MASKED_DEPTH,
        maxArrayLength: null,
        maxStringLength: null,
      });
  const clean = text(shown);
  return clean === shown ? value : clean;
}

/** Withholds the secrets of the server in the message, the annotations and the cause of a line. */
const withholding =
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
        cause: SharedObservability.redactCauseCredentials(options.cause, text),
      });
    });

export const layer = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const withhold = withholding((yield* LogMask.LogMask).text);
  const hostName = yield* HostProcess.Hostname;
  const layerMinimumLogLevel = Layer.succeed(References.MinimumLogLevel, config.logLevel);

  const logs = config.otlpLogsExport;
  const otlpLogger =
    config.otlpLogsUrl === undefined
      ? undefined
      : OtlpLogger.make({
          url: config.otlpLogsUrl,
          exportInterval: `${logs.exportIntervalMs} millis`,
          headers: logs.headers,
          resource: ServerConfig.otlpResource(config, hostName),
        }).pipe(Effect.map(redactingCredentials), Effect.map(withhold));

  // Logger.layer replaces the whole set; name every logger here.
  // OTLP includes traced messages as log records, so also using tracerLogger would duplicate in-span exports.
  const layerLogger = Logger.layer(
    otlpLogger === undefined
      ? [withhold(consolePretty()), Logger.tracerLogger]
      : [withhold(consolePretty()), otlpLogger],
    { mergeWithExisting: false },
  ).pipe(
    Layer.provide(OtlpExporter.layerFlusher),
    Layer.provide(OtlpExportFailures.layer("logs")),
    Layer.provide(SharedObservability.layerOtlpSerialization(logs.protocol)),
  );

  return Layer.mergeAll(layerLogger, layerMinimumLogLevel);
}).pipe(Layer.unwrap);
