import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { TestClock } from "effect/testing";

import {
  deadlinePast,
  isOutage,
  layerStorageWaits,
  makeStorageHealth,
  StorageHealth,
  StorageWaits,
} from "./storageWait.ts";

const refusal = (errcode: number) => ({
  _tag: "SqlError",
  reason: { _tag: "UnknownError", cause: { errcode } },
});
const layer = layerStorageWaits.pipe(
  Layer.provide(Layer.sync(StorageHealth, makeStorageHealth)),
  Layer.fresh,
);

it("tells a database that takes no write from a write it never takes", () => {
  // Busy, locked, read-only, disk error, full, cannot open; then with an extended code.
  for (const code of [5, 6, 8, 10, 13, 14, 1032, 778]) assert.isTrue(isOutage(refusal(code)));
  // Too big, constraint, mismatch, no such table.
  for (const code of [18, 19, 20, 1, 787]) assert.isFalse(isOutage(refusal(code)));
  assert.isTrue(isOutage({ _tag: "AutomationStorageError", cause: refusal(13) }));
  assert.isFalse(isOutage(new Error("disk full")));
});

it("gives a deadline back the time of an outage, counted from when it was opened", () => {
  const at = (minute: number) => DateTime.formatIso(DateTime.makeUnsafe(minute * 60_000));
  const outage = { id: 1, from: 60 * 60_000, until: 120 * 60_000 };
  assert.strictEqual(deadlinePast(outage, at(90), at(0)), at(150));
  assert.strictEqual(deadlinePast(outage, at(130), at(80)), at(170));
  assert.strictEqual(deadlinePast(outage, at(50), at(0)), at(50));
  assert.strictEqual(deadlinePast(outage, at(200), at(130)), at(200));
});

it.effect("tries one waiting write at a time, and stores each once when it can", () =>
  Effect.gen(function* () {
    const { through } = yield* StorageWaits;
    const db = { down: true, tries: 0, now: 0, together: 0, stored: [] as Array<number> };
    const save = (index: number) =>
      Effect.gen(function* () {
        db.tries++;
        db.now++;
        db.together = Math.max(db.together, db.now);
        yield* Effect.yieldNow;
        db.now--;
        if (db.down) return yield* Effect.fail(refusal(13));
        db.stored.push(index);
        return index;
      });
    const all = yield* Effect.forEach(Array.from({ length: 50 }), (_, index) =>
      Effect.forkChild(through(save(index))),
    );
    yield* TestClock.adjust("1 second");
    db.tries = 0;
    db.together = 0;
    yield* TestClock.adjust("10 minutes");
    assert.isAtMost(db.tries, 70);
    assert.strictEqual(db.together, 1);
    db.down = false;
    yield* TestClock.adjust("11 seconds");
    assert.deepStrictEqual(
      (yield* Effect.forEach(all, Fiber.join)).toSorted((left, right) => left - right),
      Array.from({ length: 50 }, (_, index) => index),
    );
    assert.lengthOf(db.stored, 50);
    assert.strictEqual(db.together, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("fails at once on a write the database never takes", () =>
  Effect.gen(function* () {
    const { through } = yield* StorageWaits;
    assert.deepStrictEqual(yield* Effect.flip(through(Effect.fail(refusal(19)))), refusal(19));
  }).pipe(Effect.provide(layer)),
);

it.effect("ends every wait as the server stops, even one that cannot be interrupted", () =>
  Effect.gen(function* () {
    const { through, stopping } = yield* StorageWaits;
    const waits = yield* Effect.forEach([1, 2, 3], () =>
      Effect.forkChild(Effect.uninterruptible(through(Effect.fail(refusal(13))))),
    );
    yield* TestClock.adjust("1 minute");
    yield* stopping;
    for (const wait of waits) assert.isTrue(Exit.isFailure(yield* Fiber.await(wait)));
  }).pipe(Effect.provide(layer)),
);
