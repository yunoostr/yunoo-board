import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

/**
 * Withholds the secrets of the server in what it logs and traces. Those are written at once and
 * from below the database, so the secrets come to them each time they are read.
 */
export class LogMask extends Context.Service<
  LogMask,
  {
    readonly text: (text: string) => string;
    readonly set: (text: (text: string) => string) => void;
    /** What reads the secrets again and gives them to `set`. Runs now too. */
    readonly follow: (read: Effect.Effect<void>) => Effect.Effect<void>;
    /** After a secret is stored: nothing logs it before the next read. */
    readonly refresh: Effect.Effect<void>;
  }
>()("yunoo/observability/LogMask") {}

export const layer = Layer.sync(LogMask, () => {
  let current = (text: string) => text;
  let read: Effect.Effect<void> = Effect.void;
  return LogMask.of({
    text: (text) => current(text),
    set: (text) => {
      current = text;
    },
    follow: Effect.fn("LogMask.follow")(function* (next) {
      read = next;
      yield* next;
    }),
    refresh: Effect.suspend(() => read),
  });
});

/** `refresh` of the server, or nothing where no log is masked. */
export const refresh: Effect.Effect<Effect.Effect<void>> = Effect.map(
  Effect.serviceOption(LogMask),
  Option.match({ onNone: () => Effect.void, onSome: (mask) => mask.refresh }),
);
