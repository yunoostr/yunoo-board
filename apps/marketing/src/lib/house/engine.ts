// The engine of the house. Everything moves through the browser's own animations, on `transform`,
// `opacity` and a few custom properties. All of them are in one list, so one call pauses the house.

/** Arrives fast, settles gently. */
export const EASE_OUT = "cubic-bezier(.23,1,.32,1)";
/** Crosses from one place to another. */
export const EASE_IN_OUT = "cubic-bezier(.77,0,.175,1)";
/** Gravity. */
export const FALL = "cubic-bezier(.5,0,.75,0)";

export const between = (from: number, to: number): number => from + Math.random() * (to - from);

/** Picks an entry at random, but not `except` when there is another choice. */
export function pick<T>(list: readonly T[], except?: T): T | undefined {
  const others = list.filter((entry) => entry !== except);
  return others[Math.floor(Math.random() * others.length)] ?? list[0];
}

const em = (units: number) => `${+(units / 100).toFixed(4)}em`;

/** A pose in units of the drawing (1em is 100 units), so the house moves the same at every size. */
export const pose = (x = 0, y = 0, angle = 0, scaleX = 1, scaleY = scaleX): Keyframe => ({
  transform: `translate(${em(x)},${em(y)}) rotate(${angle}deg) scale(${scaleX},${scaleY})`,
});

export type Frames = Keyframe[] | PropertyIndexedKeyframes;
/** Milliseconds, or the full options. */
export type Timing = number | KeyframeAnimationOptions;
type Drawn = HTMLElement | SVGElement;

const running = new Set<Animation>();
let paused = false;

/** Stops or resumes everything in the house, waits included. */
export function setPaused(value: boolean): void {
  if (paused === value) return;
  paused = value;
  for (const animation of running) {
    if (paused) animation.pause();
    else animation.play();
  }
}

function track(animation: Animation): Animation {
  if (paused) animation.pause();
  running.add(animation);
  const forget = () => running.delete(animation);
  animation.finished.then(forget, forget);
  return animation;
}

function start(element: Element, frames: Frames, timing: Timing): Animation {
  const { easing, ...options } = typeof timing === "number" ? { duration: timing } : timing;
  if (!Array.isArray(frames)) {
    return track(element.animate(frames, { fill: "both", easing: easing ?? EASE_OUT, ...options }));
  }
  // The curve applies between two poses and not to the whole gesture, so its beats stay as written.
  const curve = easing ?? (frames.length > 2 ? "ease-in-out" : EASE_OUT);
  const eased = frames.map((frame) => ({ easing: curve, ...frame }));
  return track(element.animate(eased, { fill: "both", ...options }));
}

/** An interrupted act ends with an `AbortError`: the rest of it must not play. */
export function ignoreInterruption(error: Error): void {
  if (error.name !== "AbortError") throw error;
}

/** Something that plays one act at a time, with the elements and the small effects it owns. */
export class Actor {
  readonly parts: Partial<Record<string, Drawn>> = {};
  /** Changes each time another act takes over. */
  turn = 0;
  private readonly animations = new Set<Animation>();
  private nextEffect = 0;

  constructor(
    readonly root: HTMLElement,
    private readonly effects: HTMLElement[] = [],
  ) {
    for (const part of root.querySelectorAll<Drawn>("[data-part]")) {
      this.parts[part.dataset.part!] = part;
    }
  }

  /** Animates an element, or one of the parts by name. Rejects when the act is interrupted. */
  move(target: Drawn | string, frames: Frames, timing: Timing): Promise<Animation> {
    const element = typeof target === "string" ? this.parts[target] : target;
    if (!element) throw new Error(`The house has no part named ${String(target)}`);
    return this.own(start(element, frames, timing));
  }

  /** Waits on the same clock as the animations, so a pause holds it too. */
  wait(duration: number): Promise<Animation> {
    const clock = new Animation(new KeyframeEffect(null, null, { duration }));
    clock.play();
    return this.own(track(clock));
  }

  /** Sends one small drawing along a path. It fades out at the end. */
  effect(drawing: string, path: Keyframe[], timing: Timing): Promise<Animation> {
    const element = this.effects[this.nextEffect++ % this.effects.length]!;
    element.innerHTML = drawing;
    const frames = path.map((frame, index) => ({
      opacity: index === path.length - 1 ? 0 : 1,
      ...frame,
    }));
    return this.move(element, frames, timing);
  }

  /** The element of the last effect, to carry on with it. */
  get lastEffect(): HTMLElement {
    return this.effects[(this.nextEffect - 1) % this.effects.length]!;
  }

  /** Stops everything and brings each element back from where it stands. */
  rest(duration = 160): Promise<Animation> {
    const before = new Map<Element, { transform: string; opacity: string }>();
    for (const { effect } of this.animations) {
      const element = effect instanceof KeyframeEffect ? effect.target : null;
      if (!element || before.has(element)) continue;
      const { transform, opacity } = getComputedStyle(element);
      before.set(element, { transform, opacity });
    }
    this.cancel();
    for (const [element, from] of before) {
      const { transform, opacity } = getComputedStyle(element);
      if (from.transform === transform && from.opacity === opacity) continue;
      void this.own(start(element, [{ offset: 0, ...from }], { duration, fill: "none" }));
    }
    return this.wait(duration);
  }

  /** Plays `act` in place of the current one, then `after`. Safe to call twenty times in a row. */
  async play(act: () => Promise<void>, after?: () => void): Promise<void> {
    const turn = ++this.turn;
    try {
      void this.rest(90);
      await act();
      this.assertTurn(turn);
      await this.rest(220);
    } catch (error) {
      if (error instanceof Error) return ignoreInterruption(error);
      throw error;
    }
    if (turn === this.turn) after?.();
  }

  /** Ends an act whose turn is over. When an act is replaced in the very frame where one of its steps
   *  ends, that step has no animation left to cancel, and the act would carry on. */
  assertTurn(turn: number): void {
    if (turn !== this.turn) throw new DOMException("Another act took over", "AbortError");
  }

  /** Stops at once, without going back to rest smoothly. */
  stop(): void {
    this.turn++;
    this.cancel();
  }

  private cancel() {
    for (const animation of this.animations) animation.cancel();
    this.animations.clear();
  }

  private own(animation: Animation): Promise<Animation> {
    this.animations.add(animation);
    const forget = () => this.animations.delete(animation);
    const fill = animation.effect?.getTiming().fill;
    const holdsItsLastPose = fill === "both" || fill === "forwards";
    // Most gestures run beside the act and nobody awaits them.
    animation.finished.then(() => {
      if (!holdsItsLastPose) forget();
    }, ignoreInterruption);
    // Sent by the browser when a newer animation covers the last pose of this one.
    animation.addEventListener("remove", forget);
    return animation.finished;
  }
}
