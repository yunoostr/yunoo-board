import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { layerKnownAddresses } from "./testing/knownAddresses.ts";
import {
  WEBHOOK_BYTES_PER_CALL,
  WEBHOOK_BYTES_PER_MINUTE,
  WEBHOOK_MAX_BODY_BYTES,
  WebhookIntake,
} from "./WebhookIntake.ts";

const FLOODED = { hookId: "auto-flooded", token: "right" };
const OTHER = { hookId: "auto-other", token: "right" };
const layer = layerKnownAddresses([FLOODED, OTHER]);

const sent = (...sizes: ReadonlyArray<number>) => ({
  stream: Stream.fromIterable(sizes.map((size) => new Uint8Array(size))),
});
const LARGE = WEBHOOK_MAX_BODY_BYTES - WEBHOOK_BYTES_PER_CALL;

it.effect("reads nothing of a call to an address it does not know", () =>
  Effect.gen(function* () {
    const intake = yield* WebhookIntake;
    let reads = 0;
    const watched = { stream: Stream.fromEffect(Effect.sync(() => new Uint8Array(++reads))) };
    for (const address of [
      { ...FLOODED, token: "wrong" },
      { hookId: "auto-none", token: "right" },
    ]) {
      assert.strictEqual(yield* Effect.flip(intake.read(address, watched)), "not_found");
    }
    assert.strictEqual(reads, 0);
    assert.lengthOf(yield* intake.read(FLOODED, watched), 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("puts a body back together, and refuses one too large however it comes", () =>
  Effect.gen(function* () {
    const intake = yield* WebhookIntake;
    const parts = { stream: Stream.make(new Uint8Array([1, 2]), new Uint8Array([3])) };
    assert.deepStrictEqual(yield* intake.read(OTHER, parts), new Uint8Array([1, 2, 3]));
    assert.lengthOf(yield* intake.read(OTHER, sent()), 0);
    assert.lengthOf(yield* intake.read(OTHER, sent(WEBHOOK_MAX_BODY_BYTES)), 1024 * 1024);
    const over = yield* Effect.flip(intake.read(OTHER, sent(WEBHOOK_MAX_BODY_BYTES, 1)));
    assert.strictEqual(over, "body_too_large");
  }).pipe(Effect.provide(layer)),
);

it.effect("a flood of large calls to one address leaves the others alone, and ends", () =>
  Effect.gen(function* () {
    const intake = yield* WebhookIntake;
    // The sixty calls an address takes in a minute, as large as can be, all fit.
    for (let count = 0; count < 64; count++) yield* intake.read(FLOODED, sent(LARGE));
    assert.strictEqual(yield* Effect.flip(intake.read(FLOODED, sent(1))), "rate_limited");
    assert.lengthOf(yield* intake.read(OTHER, sent(LARGE)), LARGE);
    yield* TestClock.adjust("1 minute");
    assert.lengthOf(yield* intake.read(FLOODED, sent(LARGE)), LARGE);
  }).pipe(Effect.provide(layer)),
);

it.effect("stops reading a body once its address was sent too much", () =>
  Effect.gen(function* () {
    const intake = yield* WebhookIntake;
    for (let count = 0; count < 63; count++) yield* intake.read(FLOODED, sent(LARGE));
    let reads = 0;
    const part = Effect.sync(() => {
      reads++;
      return new Uint8Array(LARGE / 2);
    });
    const half = { stream: Stream.fromEffect(part) };
    const whole = { stream: Stream.fromEffectRepeat(part).pipe(Stream.take(3)) };
    yield* intake.read(FLOODED, half);
    // A little is left: enough for the next call to begin, and not for all of its body.
    yield* intake.read(FLOODED, sent(LARGE / 2 - 3 * WEBHOOK_BYTES_PER_CALL));
    reads = 0;
    assert.strictEqual(yield* Effect.flip(intake.read(FLOODED, whole)), "rate_limited");
    assert.strictEqual(reads, 2);
  }).pipe(Effect.provide(layer)),
);

it.effect("counts empty calls too, and those a wrong token makes for nobody", () =>
  Effect.gen(function* () {
    const intake = yield* WebhookIntake;
    const calls = WEBHOOK_BYTES_PER_MINUTE / WEBHOOK_BYTES_PER_CALL;
    const wrong = { ...FLOODED, token: "wrong" };
    for (let count = 0; count < 100; count++) yield* Effect.flip(intake.read(wrong, sent(LARGE)));
    for (let count = 0; count < calls; count++) yield* intake.read(FLOODED, sent());
    assert.strictEqual(yield* Effect.flip(intake.read(FLOODED, sent())), "rate_limited");
  }).pipe(Effect.provide(layer)),
);

it.effect("lets go of a body that does not come, which costs its address little", () =>
  Effect.gen(function* () {
    const intake = yield* WebhookIntake;
    for (let round = 0; round < 3; round++) {
      const slow = yield* Effect.forEach(Array.from({ length: 100 }), () =>
        Effect.gen(function* () {
          const reading = yield* Deferred.make<void>();
          const stalled = Stream.concat(
            Stream.make(new Uint8Array(1)),
            Stream.fromEffect(Effect.andThen(Deferred.succeed(reading, undefined), Effect.never)),
          );
          const call = yield* Effect.forkChild(
            Effect.flip(intake.read(FLOODED, { stream: stalled })),
          );
          yield* Deferred.await(reading);
          return call;
        }),
      );
      assert.lengthOf(yield* intake.read(FLOODED, sent(LARGE)), LARGE);
      yield* TestClock.adjust("30 seconds");
      const ends = yield* Effect.forEach(slow, Fiber.join);
      assert.deepStrictEqual(new Set(ends), new Set(["timed_out"]));
    }
  }).pipe(Effect.provide(layer)),
);
