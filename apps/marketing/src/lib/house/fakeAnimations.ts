// The animations of the browser, for the tests of the house.
import { vi } from "vite-plus/test";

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

/** An element of the house. */
export const drawn = () => ({
  style: {},
  animate(this: object, frames: Keyframe[], timing: FakeTiming) {
    return new FakeAnimation(new FakeEffect(this, frames, timing));
  },
});

/** With fake timers, time moves every animation of the house. */
export function stubAnimations() {
  vi.stubGlobal("Animation", FakeAnimation);
  vi.stubGlobal("KeyframeEffect", FakeEffect);
  vi.stubGlobal("getComputedStyle", () => ({ transform: "none", opacity: "1" }));
}
