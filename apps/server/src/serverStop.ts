import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";

// The service and the desktop app kill a server that takes longer than five seconds. One started
// by hand has nobody to do it.
const STOP_WITHIN = Duration.seconds(40);

// Long enough to store what a busy server has taken in, short enough to stop well before the five
// seconds whatever comes.
const TAKES_IN_FOR = Duration.seconds(1);

export const makeServerStop = () => {
  const asked = Latch.makeUnsafe();
  let askedAt: number | undefined;
  /** How long it still takes things in; undefined while no stop is asked. */
  const left = Effect.map(Clock.currentTimeMillis, (now) =>
    askedAt === undefined
      ? undefined
      : Math.max(0, askedAt + Duration.toMillis(TAKES_IN_FOR) - now),
  );
  return {
    ask: Effect.flatMap(Clock.currentTimeMillis, (now) => {
      askedAt ??= now;
      return Effect.asVoid(asked.open);
    }),
    /** From then on no run is begun: it is stored, and the next start of the server begins it. */
    isAsked: () => askedAt !== undefined,
    /** From then on what is not stored yet is turned away. */
    isShut: Effect.map(left, (ms) => ms === 0),
    /** Waits for that. Without a stop, it never comes. */
    shut: asked.await.pipe(
      Effect.andThen(left),
      Effect.flatMap((ms) => Effect.sleep(Duration.millis(ms ?? 0))),
    ),
  };
};

/**
 * The stop of this server, and of nothing less: an engine that is replaced asks for none. Each
 * server has its own; the one there is without a server is never asked for.
 */
export const ServerStop = Context.Reference("yunoo/serverStop/ServerStop", {
  defaultValue: makeServerStop,
});

/** Asks for the stop as it closes: goes above what the stop waits for. */
export const layerAsksStop = Layer.effectDiscard(
  Effect.flatMap(ServerStop, (stop) => Effect.addFinalizer(() => stop.ask)),
);

/** The parts that are closing now, outermost first. */
const closing = new Set<string>();

/** Names a part of the server, so that a stop that hangs in it can say so. */
export const stopsAs =
  (part: string) =>
  <A, E, R>(layer: Layer.Layer<A, E, R>): Layer.Layer<A, E, R> =>
    Layer.fromBuildMemo((memoMap, scope) =>
      Effect.gen(function* () {
        // Finalizers run last added first: this one runs once the part is closed.
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => closing.delete(part)),
        );
        const built = yield* Layer.buildWithMemoMap(layer, memoMap, scope);
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => closing.add(part)),
        );
        return built;
      }),
    );

/**
 * Exits the process when `run`, once interrupted, takes too long to close. What it was doing is
 * stored, and goes on at the next start as after a power cut.
 */
export const withinStopLimit = <A, E, R>(
  run: Effect.Effect<A, E, R>,
  exit: () => void = () => process.exit(1),
) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const running = yield* Effect.forkDetach(run);
      return yield* restore(Fiber.join(running)).pipe(
        Effect.onInterrupt(() =>
          Effect.gen(function* () {
            const limit = yield* Effect.sleep(STOP_WITHIN).pipe(
              Effect.andThen(
                Effect.suspend(() =>
                  Effect.logError("The server did not stop in time and exits now", {
                    closing: [...closing],
                  }),
                ),
              ),
              Effect.andThen(Effect.sync(exit)),
              Effect.forkDetach,
            );
            yield* Fiber.interrupt(running);
            yield* Fiber.interrupt(limit);
          }),
        ),
      );
    }),
  );
