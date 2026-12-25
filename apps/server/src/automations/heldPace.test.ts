import { assert, describe, it } from "@effect/vitest";

import { type Batch, lastStartAt, nextBatch, STARTS_PER_HOUR } from "./heldPace.ts";

const HOUR = 60;

/** Numbers drawn the same way at each run. */
const drawing = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;
  return (seed >> 8) / 0x7fffff;
};

/**
 * One click on `kept` starts, then a minute at a time as the server does it: kept ones at their
 * pace, one that finds none kept at once, and a pause at twenty of those in an hour. `made` says
 * how many starts each one makes later, `comes` how many come by themselves.
 */
const simulated = (options: {
  readonly kept: number;
  readonly days: number;
  readonly made?: () => { readonly count: number; readonly after: number };
  readonly comes?: (minute: number) => number;
}) => {
  const starts: Array<number> = [];
  const due = new Map<number, number>();
  let held = options.kept;
  let inBatch = options.kept;
  let batch: Batch | null = { size: options.kept, few: 0 };
  let countedFrom = 0;
  let most = 0;
  const start = (minute: number) => {
    starts.push(minute);
    const { count, after } = options.made?.() ?? { count: 0, after: 0 };
    if (count > 0) due.set(minute + after, (due.get(minute + after) ?? 0) + count);
  };
  const lastHour = (minute: number) =>
    starts.filter((each) => each > minute - HOUR && each >= countedFrom).length;
  for (let minute = 0; minute < options.days * 24 * HOUR; minute++) {
    const coming = (due.get(minute) ?? 0) + (options.comes?.(minute) ?? 0);
    for (let each = 0; each < coming; each++) {
      if (held > 0) {
        held += 1;
        continue;
      }
      if (batch !== null) {
        batch = null;
        countedFrom = minute;
      }
      if (lastHour(minute) >= STARTS_PER_HOUR) return { starts, pausedAt: minute, most };
      start(minute);
    }
    while (held > 0 && batch !== null) {
      if (inBatch === 0) {
        batch = nextBatch(batch, held);
        if (batch === null) return { starts, pausedAt: minute, most };
        inBatch = held;
      }
      const before = lastHour(minute);
      if (before >= STARTS_PER_HOUR) break;
      start(minute);
      most = Math.max(most, before + 1);
      held -= 1;
      inBatch -= 1;
    }
  }
  return { starts, pausedAt: null, most };
};

describe("the pace of kept starts", () => {
  it.each([1, 5, 19, 20, 21, 200])(
    "stops a loop of %i soon after one click, however fast it goes",
    (kept) => {
      for (let after = 1; after <= 180; after++) {
        const { starts, pausedAt, most } = simulated({
          kept,
          days: 14,
          made: () => ({ count: 1, after }),
        });
        assert.isAtMost(most, STARTS_PER_HOUR);
        // At twenty an hour or less by itself, it is no more stopped than one never paused.
        if ((kept * HOUR) / after <= STARTS_PER_HOUR && pausedAt === null) continue;
        assert.isNotNull(pausedAt, `each makes another ${after} minutes later`);
        assert.isAtMost(starts.length, kept * 2 + 2 * STARTS_PER_HOUR);
      }
    },
  );

  it("stops loops drawn at random", () => {
    const draw = drawing(7);
    for (let round = 0; round < 3_000; round++) {
      const kept = 20 + Math.floor(draw() * 181);
      const slowest = 1 + Math.floor(draw() * 50);
      const { starts, pausedAt, most } = simulated({
        kept,
        days: 14,
        made: () => ({
          count: 1 + Math.floor(draw() * 2),
          after: 1 + Math.floor(draw() * slowest),
        }),
      });
      assert.isNotNull(pausedAt, `round ${round}`);
      assert.isAtMost(starts.length, kept * 2 + 2 * STARTS_PER_HOUR, `round ${round}`);
      assert.isAtMost(most, STARTS_PER_HOUR);
    }
  });

  it("never asks again for one that starts ten times an hour, whatever it had kept", () => {
    const draw = drawing(11);
    for (let round = 0; round < 1_000; round++) {
      const kept = 1 + Math.floor(draw() * 200);
      const perHour = draw() * 10;
      const offset = draw();
      const comes = (minute: number) =>
        Math.floor(((minute + 1) * perHour) / HOUR + offset) -
        Math.floor((minute * perHour) / HOUR + offset);
      const { starts, pausedAt } = simulated({ kept, days: 7, comes });
      assert.isNull(pausedAt, `${kept} kept, ${perHour} an hour`);
      const came = Array.from({ length: 7 * 24 * HOUR }, (_, minute) => comes(minute));
      assert.strictEqual(
        starts.length,
        came.reduce((total, each) => total + each, kept),
      );
    }
  });

  it("lets a few through, twenty in all, and more only while they lessen", () => {
    assert.deepStrictEqual(nextBatch({ size: 180, few: 0 }, 90), { size: 90, few: 0 });
    assert.deepStrictEqual(nextBatch({ size: 180, few: 0 }, 110), { size: 110, few: 20 });
    assert.isNull(nextBatch({ size: 180, few: 0 }, 111));
    assert.deepStrictEqual(nextBatch({ size: 1, few: 0 }, 1), { size: 1, few: 1 });
    assert.deepStrictEqual(nextBatch({ size: 3, few: 0 }, 21), { size: 21, few: 20 });
    assert.isNull(nextBatch({ size: 3, few: 0 }, 22));
    assert.isNull(nextBatch({ size: 20, few: 20 }, 11));
    assert.deepStrictEqual(nextBatch({ size: 20, few: 20 }, 10), { size: 10, few: 20 });
  });

  it("says when the last one goes", () => {
    const hour = 3_600_000;
    const now = 100 * hour;
    assert.strictEqual(lastStartAt([], 20, now), now);
    assert.strictEqual(lastStartAt([], 21, now), now + hour);
    assert.strictEqual(lastStartAt([], 180, now), now + 8 * hour);
    // Twenty went ten minutes ago: the next twenty wait for fifty more.
    const recent = Array.from({ length: 20 }, () => now - hour / 6);
    assert.strictEqual(lastStartAt(recent, 1, now), now + (hour * 5) / 6);
    assert.strictEqual(lastStartAt(recent, 160, now), now + (hour * 5) / 6 + 7 * hour);
  });
});
