import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Actor } from "./engine";
import { drawn, stubAnimations } from "./fakeAnimations";
import { Hand } from "./hand";
import { Turns } from "./household";
import type { Resident } from "./resident";

const PARTS = ["hand", "hand-point", "hand-fist", "hand-type0", "hand-type1", "hand-type2"];

function marin() {
  const parts = PARTS.map((part) => ({ ...drawn(), dataset: { part } }));
  const root = { querySelectorAll: () => parts };
  return Object.assign(new Actor(root as never), {
    x: 0,
    y: 0,
    faces: "left",
  }) as never as Resident;
}

/** Every time something moved, in order. */
function watch(a: Resident) {
  const moved: string[] = [];
  const move = a.move.bind(a);
  a.move = (target, frames, timing) => {
    moved.push(String(target));
    return move(target, frames, timing);
  };
  return moved;
}

beforeEach(() => {
  vi.useFakeTimers();
  stubAnimations();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Hand", () => {
  it("stays in when another act takes over in the frame where a gesture ends", async () => {
    const a = marin();
    const moved = watch(a);
    void a.play(async () => {
      const hand = await Hand.out(a, "point", [10, 10]);
      await hand.go([20, 20], 400);
      await hand.away();
    });
    await vi.advanceTimersByTimeAsync(460);
    // `go` ends, and before the act carries on, the lamp goes off.
    vi.advanceTimersByTime(400);
    void a.play(async () => {});
    moved.length = 0;
    await vi.advanceTimersByTimeAsync(2000);

    expect(moved).toEqual([]);
  });

  it("leaves no error behind when a gesture running beside the act is cut", async () => {
    const a = marin();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    void a.play(async () => {
      const hand = await Hand.out(a, "point", [10, 10]);
      void hand.go([20, 20], 400);
      void hand.become("fist");
      void hand.type(6);
      await hand.tap();
    });
    await vi.advanceTimersByTimeAsync(500);
    a.stop();
    await vi.advanceTimersByTimeAsync(100);
    process.off("unhandledRejection", unhandled);

    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe("Turns", () => {
  it("keeps the quiet time when everyone is stopped at once", async () => {
    const turns = new Turns();
    const [first, second] = [marin(), marin()];
    await turns.take(first);
    turns.clear();
    void turns.take(second);

    await vi.advanceTimersByTimeAsync(2100);
    expect(turns.isHeldBy(second)).toBe(false);
    await vi.advanceTimersByTimeAsync(700);
    expect(turns.isHeldBy(second)).toBe(true);
  });

  it("is not taken by someone whose act was replaced while waiting", async () => {
    const turns = new Turns();
    const [first, second] = [marin(), marin()];
    await turns.take(first);
    const waiting = turns.take(second).catch((error: Error) => error.name);
    turns.release(first);
    second.turn++;
    await vi.advanceTimersByTimeAsync(5000);

    expect(await waiting).toBe("AbortError");
    expect(turns.isHeldBy(second)).toBe(false);
  });
});
