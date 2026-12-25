import {
  isDroppableRoutineOtlpRecord,
  type RedactText,
  type TraceRecord,
  type TraceSink,
} from "@yunoo/shared/observability";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export class BrowserTraceCollector extends Context.Service<
  BrowserTraceCollector,
  {
    readonly record: (records: ReadonlyArray<TraceRecord>) => Effect.Effect<void>;
    /** For what a browser sent, before any of it is cut, kept or sent on. */
    readonly redact: RedactText;
  }
>()("yunoo/observability/BrowserTraceCollector") {}

/** @public */
export const make = (
  sink: TraceSink,
  options: { readonly sampleRoutineSpans: boolean; readonly redact: RedactText },
): BrowserTraceCollector["Service"] =>
  BrowserTraceCollector.of({
    redact: options.redact,
    record: Effect.fn("BrowserTraceCollector.record")(function (records) {
      return Effect.sync(() => {
        for (const record of records) {
          if (
            options.sampleRoutineSpans &&
            record.type === "otlp-span" &&
            isDroppableRoutineOtlpRecord(record)
          ) {
            continue;
          }
          sink.push(record);
        }
      });
    }),
  });

export const layer = (sink: TraceSink, options: Parameters<typeof make>[1]) =>
  Layer.succeed(BrowserTraceCollector, make(sink, options));
