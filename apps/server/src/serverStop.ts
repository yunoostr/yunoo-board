import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";

// The service and the desktop app kill a server that takes longer than five seconds. One started
// by hand has nobody to do it.
const STOP_WITHIN = Duration.seconds(40);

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
