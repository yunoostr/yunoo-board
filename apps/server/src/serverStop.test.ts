import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as TestClock from "effect/testing/TestClock";

import { stopsAs, withinStopLimit } from "./serverStop.ts";

/** A server of two parts: the second one stops once `stopped` says so. */
const server = (stopped: Deferred.Deferred<void>, up: Deferred.Deferred<void>) =>
  Layer.launch(
    Layer.effectDiscard(Deferred.succeed(up, undefined)).pipe(
      Layer.provide(
        Layer.effectDiscard(Effect.addFinalizer(() => Deferred.await(stopped))).pipe(
          stopsAs("workflows"),
        ),
      ),
      stopsAs("services"),
      Layer.provide(Layer.empty.pipe(stopsAs("database"))),
    ),
  );

it.effect("exits when the server does not stop in time, and names the part that hangs", () => {
  const logged: Array<string> = [];
  const stopped = Deferred.makeUnsafe<void>();
  return Effect.gen(function* () {
    let exits = 0;
    const up = yield* Deferred.make<void>();
    const running = yield* withinStopLimit(server(stopped, up), () => void exits++).pipe(
      Effect.forkChild,
    );
    yield* Deferred.await(up);
    yield* TestClock.adjust("5 minutes");
    const stopping = yield* Fiber.interrupt(running).pipe(Effect.forkChild);
    yield* TestClock.adjust("39 seconds");
    assert.strictEqual(exits, 0);
    yield* TestClock.adjust("1 second");
    assert.strictEqual(exits, 1);
    assert.strictEqual(logged.length, 1);
    assert.include(logged[0], '["services","workflows"]');
    yield* Deferred.succeed(stopped, undefined);
    yield* Fiber.join(stopping);
  }).pipe(
    // Whatever failed above, the server ends, and the test with it.
    Effect.ensuring(Deferred.succeed(stopped, undefined)),
    Effect.provide(
      Logger.layer([Logger.make(({ message }) => void logged.push(JSON.stringify(message)))]),
    ),
  );
});

it.effect("a server that stops in time is left alone, and what follows has its own time", () =>
  Effect.gen(function* () {
    let exits = 0;
    const stopped = yield* Deferred.make<void>();
    const up = yield* Deferred.make<void>();
    const running = yield* withinStopLimit(server(stopped, up), () => void exits++).pipe(
      Effect.ensuring(Effect.sleep("2 minutes")),
      Effect.forkChild,
    );
    yield* Deferred.await(up);
    const stopping = yield* Fiber.interrupt(running).pipe(Effect.forkChild);
    yield* TestClock.adjust("3 seconds");
    yield* Deferred.succeed(stopped, undefined);
    yield* TestClock.adjust("3 minutes");
    yield* Fiber.join(stopping);
    assert.strictEqual(exits, 0);
  }),
);
