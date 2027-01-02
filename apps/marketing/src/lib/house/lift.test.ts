import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { Actor } from "./engine";
import { type Household, Turns } from "./household";
import { Lift } from "./lift";
import type { Resident, ResidentName } from "./resident";

/** Ends after its duration, or rejects when it is cancelled, like the one of the browser. */
class FakeAnimation extends EventTarget {
  private readonly end = Promise.withResolvers<FakeAnimation>();
  readonly finished = this.end.promise;
  private readonly clock: ReturnType<typeof setTimeout>;

  constructor(readonly effect: FakeEffect) {
    super();
    this.clock = setTimeout(() => this.end.resolve(this), effect.timing.duration);
  }

  play() {}
  pause() {}
  cancel() {
    clearTimeout(this.clock);
    this.end.reject(new DOMException("Cancelled", "AbortError"));
  }
}

interface FakeTiming {
  duration: number;
  fill?: FillMode;
}

class FakeEffect {
  constructor(
    readonly target: object | null,
    _frames: Keyframe[] | null,
    readonly timing: FakeTiming,
  ) {}

  getTiming() {
    return this.timing;
  }
}

const drawn = () => ({
  style: {},
  animate(this: object, frames: Keyframe[], timing: FakeTiming) {
    return new FakeAnimation(new FakeEffect(this, frames, timing));
  },
});

function houseWithFelix() {
  const parts = new Map<string, ReturnType<typeof drawn>>();
  const inside = {
    querySelectorAll: () => [],
    querySelector: (name: string) => {
      if (!parts.has(name)) parts.set(name, drawn());
      return parts.get(name);
    },
  };
  const felix = { name: "felix", asleep: false, folder: drawn(), bounce: () => {} };
  const house: Household = {
    inside: inside as never,
    residents: new Map<ResidentName, Resident>([["felix", felix as never]]),
    turns: new Turns(),
    isPhone: () => false,
    isStill: () => false,
    night: false,
    party: false,
    live: async () => {},
  };
  return house;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Animation", FakeAnimation);
  vi.stubGlobal("KeyframeEffect", FakeEffect);
  vi.stubGlobal("getComputedStyle", () => ({ transform: "none", opacity: "1" }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Lift", () => {
  it("delivers again when the party is cut short", async () => {
    const house = houseWithFelix();
    const taken: Actor[] = [];
    const take = house.turns.take.bind(house.turns);
    house.turns.take = (actor) => {
      taken.push(actor);
      return take(actor);
    };
    const lift = new Lift(house);
    lift.reset();

    lift.juggle();
    await vi.advanceTimersByTimeAsync(1000);
    void lift.serve(2600);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(taken).toEqual([lift]);
  });
});
