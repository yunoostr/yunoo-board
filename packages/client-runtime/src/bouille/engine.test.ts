import { describe, expect, it } from "vite-plus/test";

import { BOUILLE_STATES } from "./drawing.ts";
import {
  type BouilleEnv,
  type BouilleNode,
  type BouillePose,
  type BouilleRules,
  createBouilleEngine,
} from "./engine.ts";

function makeWorld() {
  let now = 0;
  let nextId = 1;
  const frames = new Map<number, { at: number; run: () => void }>();
  const timers = new Map<number, { at: number; run: () => void }>();
  const world = {
    reduced: false,
    hidden: false,
    frameCount: 0,
    timerCount: 0,
    pointerListeners: new Set<(x: number, y: number) => void>(),
    visibility: new Map<BouilleNode["root"], (visible: boolean) => void>(),
    changes: new Set<() => void>(),
  };
  const env: BouilleEnv = {
    now: () => now,
    requestFrame: (run) => {
      frames.set(nextId, { at: Math.ceil((now + 1) / 16) * 16, run });
      return nextId++;
    },
    cancelFrame: (id) => void frames.delete(id),
    setTimer: (run, ms) => {
      world.timerCount++;
      timers.set(nextId, { at: now + ms, run });
      return nextId++;
    },
    clearTimer: (id) => void timers.delete(id),
    random: () => 0.5,
    reducedMotion: () => world.reduced,
    hidden: () => world.hidden,
    onReducedMotionChange: (l) => (world.changes.add(l), () => world.changes.delete(l)),
    onVisibilityChange: (l) => (world.changes.add(l), () => world.changes.delete(l)),
    onPointerMove: (l) => (world.pointerListeners.add(l), () => world.pointerListeners.delete(l)),
    observeVisible: (root, l) => (
      world.visibility.set(root, l),
      () => world.visibility.delete(root)
    ),
  };
  /** Runs frames at 60 Hz and timers on time until `ms` have passed. */
  const advance = (ms: number) => {
    const end = now + ms;
    while (now < end) {
      const due = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      const frameAt = Math.min(Infinity, ...[...frames.values()].map((f) => f.at));
      const next = Math.min(end, frameAt, due ? due[1].at : Infinity);
      now = Math.max(now, next);
      if (due && due[1].at <= now) {
        timers.delete(due[0]);
        due[1].run();
      } else if (now === frameAt) {
        const [id, frame] = [...frames.entries()].find(([, f]) => f.at === frameAt)!;
        frames.delete(id);
        world.frameCount++;
        frame.run();
      }
    }
  };
  const move = (x: number, y: number) => world.pointerListeners.forEach((l) => l(x, y));
  return { env, world, advance, move };
}

function makeNode(left = 0, top = 0, size = 80) {
  const listeners = new Map<string, () => void>();
  const node = {
    root: {
      getBoundingClientRect: () => ({ left, top, width: size, height: size }),
      addEventListener: (type: string, l: () => void) => void listeners.set(type, l),
      removeEventListener: (type: string) => void listeners.delete(type),
    },
    /** The last pose drawn; null before the first and after `clear`. */
    pose: null as BouillePose | null,
    apply: (pose: BouillePose) => void (node.pose = pose),
    clear: () => void (node.pose = null),
  } satisfies BouilleNode & { pose: BouillePose | null };
  return { node, fire: (type: string) => listeners.get(type)?.() };
}

const setup = (
  size = 80,
  state: "idle" | "working" | "waiting" | "done" | "error" = "idle",
  rules?: BouilleRules,
) => {
  const w = makeWorld();
  const engine = createBouilleEngine(w.env, rules);
  const { node, fire } = makeNode(0, 0, size);
  engine.track(node);
  engine.update(node, { size, state });
  w.world.visibility.get(node.root)?.(true);
  return { ...w, engine, node, fire };
};

const blinks = (node: { pose: BouillePose | null }, advance: (ms: number) => void, ms: number) => {
  let count = 0;
  let wasShut = false;
  for (let t = 0; t < ms; t += 8) {
    advance(8);
    const shut = (node.pose?.eyeLScaleY ?? 1) < 0.3;
    if (shut && !wasShut) count++;
    wasShut = shut;
  }
  return count;
};

it("paints nothing once everything is at rest", () => {
  const { world, advance, move, node } = setup();
  move(300, 40);
  advance(3000);
  expect(node.pose!.eyesX).toBeGreaterThan(0);
  const frames = world.frameCount;
  advance(1000);
  expect(world.frameCount).toBe(frames);
});

it("settles the gaze towards the cursor without drifting past it", () => {
  const { advance, move, node } = setup();
  move(400, 40);
  advance(1500);
  const rest = node.pose;
  advance(500);
  expect(node.pose).toEqual(rest);
  const x = rest!.eyesX;
  expect(x).toBeGreaterThan(0);
  expect(x).toBeLessThanOrEqual(3.2);
  expect(rest!.bodyX).toBeLessThan(x);
});

it("blinks every 2 to 6 seconds on a large bouille", () => {
  const { advance, node } = setup(80);
  const count = blinks(node, advance, 60_000);
  expect(count).toBeGreaterThanOrEqual(10);
  expect(count).toBeLessThanOrEqual(30);
});

it("keeps a 20 px bouille still until the mouse moves", () => {
  const { advance, move, world, node } = setup(20);
  advance(100);
  const frames = world.frameCount;
  expect(blinks(node, advance, 20_000)).toBe(0);
  expect(world.frameCount).toBe(frames);
  move(200, 0);
  expect(blinks(node, advance, 1500)).toBeGreaterThanOrEqual(0);
  expect(world.frameCount).toBeGreaterThan(frames);
});

it("runs one loop and one pointer listener for ten bouilles", () => {
  const w = makeWorld();
  const engine = createBouilleEngine(w.env);
  const nodes = Array.from({ length: 10 }, (_, i) => makeNode(i * 90, 0).node);
  for (const node of nodes) {
    engine.track(node);
    engine.update(node, { size: 80, state: "idle" });
    w.world.visibility.get(node.root)?.(true);
  }
  expect(w.world.pointerListeners.size).toBe(1);
  w.move(500, 500);
  w.advance(16);
  const before = w.world.frameCount;
  w.advance(16);
  expect(w.world.frameCount - before).toBe(1);
});

it("runs nothing off-screen, in a hidden tab or under reduced motion", () => {
  const { world, advance, move, node, engine } = setup();
  advance(100);
  world.visibility.get(node.root)?.(false);
  const settledFrames = world.frameCount;
  move(300, 0);
  advance(10_000);
  expect(world.frameCount).toBe(settledFrames);
  world.visibility.get(node.root)?.(true);
  advance(100);
  const shown = world.frameCount;
  world.hidden = true;
  world.changes.forEach((l) => l());
  advance(10_000);
  expect(world.frameCount).toBe(shown);
  world.hidden = false;
  world.reduced = true;
  world.changes.forEach((l) => l());
  move(0, 300);
  advance(10_000);
  expect(world.frameCount).toBe(shown);
  expect(node.pose).toBeNull();
  engine.update(node, { size: 80, state: "waiting" });
  advance(10_000);
  expect(world.frameCount).toBe(shown);
});

it("squishes and shows the happy eyes on a click, then winks on repeated clicks", () => {
  const { advance, node, fire } = setup();
  fire("click");
  advance(100);
  expect(node.pose!.joy).toBe(true);
  advance(1500);
  expect(node.pose!.joy).toBe(false);
  fire("click");
  advance(100);
  fire("click");
  advance(100);
  fire("click");
  advance(50);
  expect(node.pose!.eyeRScaleY).toBeLessThan(1);
});

it("hops every 4 s while waiting and not at all for a state that lasts one render", () => {
  const { advance, node, engine } = setup(80, "idle");
  engine.update(node, { size: 80, state: "waiting" });
  engine.update(node, { size: 80, state: "idle" });
  advance(10_000);
  expect(node.pose!.lift).toBe(0);
  engine.update(node, { size: 80, state: "waiting" });
  advance(4050);
  expect(node.pose!.lift).not.toBe(0);
});

it("breathes only when large and active, and stops on a 20 px bouille", () => {
  const big = setup(80, "working");
  big.advance(2000);
  const a = big.node.pose!.scaleY;
  big.advance(500);
  expect(big.node.pose!.scaleY).not.toBe(a);
  const small = setup(20, "working");
  small.advance(2000);
  const still = small.node.pose;
  small.advance(2000);
  expect(small.node.pose).toEqual(still);
});

it("a 20 px waiting bouille hops only once the mouse has moved", () => {
  const { advance, move, node } = setup(20, "waiting");
  const still = setup(20, "waiting");
  still.advance(4300);
  expect(still.node.pose!.lift).toBe(0);
  advance(3900);
  move(50, 50);
  advance(300);
  expect(node.pose!.lift).not.toBe(0);
});

it("a sleeping bouille does not blink at any size while the mouse is still", () => {
  const w = makeWorld();
  const engine = createBouilleEngine(w.env);
  const { node } = makeNode(0, 0, 64);
  engine.track(node);
  engine.update(node, { size: 64, state: "idle", sleeps: true });
  w.world.visibility.get(node.root)?.(true);
  expect(blinks(node, w.advance, 12_000)).toBe(0);
});

describe("with a body that bends", () => {
  const BENDS: BouilleRules = { outline: true };

  it("goes from one pose to the next without a jump, even when interrupted, then rests", () => {
    const { advance, node, engine, world } = setup(36, "idle", BENDS);
    advance(100);
    expect(node.pose!.outline).toBeNull();
    const shares = () => node.pose!.outline!;
    engine.update(node, { size: 36, state: "waiting" });
    expect(shares()).toEqual([1, 0, 0, 0, 0]);
    advance(64);
    const before = shares();
    engine.update(node, { size: 36, state: "error" });
    expect(shares()).toEqual(before);
    advance(64);
    expect(shares().reduce((sum, share) => sum + share, 0)).toBeCloseTo(1);
    advance(3000);
    expect(node.pose!.outline).toBeNull();
    const { frameCount } = world;
    advance(1000);
    expect(world.frameCount).toBe(frameCount);
  });

  it("changes a small, hidden or motionless body at once", () => {
    const small = setup(20, "idle", BENDS);
    small.advance(100);
    small.engine.update(small.node, { size: 20, state: "error" });
    small.advance(16);
    expect(small.node.pose!.outline).toBeNull();
    const gone = setup(80, "idle", BENDS);
    gone.advance(100);
    gone.world.visibility.get(gone.node.root)?.(false);
    gone.engine.update(gone.node, { size: 80, state: "error" });
    gone.world.visibility.get(gone.node.root)?.(true);
    gone.advance(16);
    expect(gone.node.pose!.outline).toBeNull();
    const calm = setup(80, "idle", BENDS);
    calm.world.reduced = true;
    calm.world.changes.forEach((l) => l());
    calm.engine.update(calm.node, { size: 80, state: "error" });
    calm.advance(1000);
    expect(calm.node.pose).toBeNull();
  });

  it("runs nothing off-screen, in a hidden window or under reduced motion, whatever the mood", () => {
    const stops: Record<string, (w: ReturnType<typeof setup>) => void> = {
      "off-screen": ({ world, node }) => world.visibility.get(node.root)?.(false),
      hidden: ({ world }) => {
        world.hidden = true;
        world.changes.forEach((l) => l());
      },
      reduced: ({ world }) => {
        world.reduced = true;
        world.changes.forEach((l) => l());
      },
    };
    for (const [why, stop] of Object.entries(stops)) {
      for (const size of [20, 36, 96]) {
        for (const from of BOUILLE_STATES) {
          for (const to of BOUILLE_STATES) {
            const w = setup(size, from, BENDS);
            w.advance(500);
            stop(w);
            w.advance(32);
            const { frameCount, timerCount } = w.world;
            w.engine.update(w.node, { size, state: to });
            w.move(10, 10);
            w.advance(10_000);
            const ran = [w.world.frameCount - frameCount, w.world.timerCount - timerCount];
            expect(ran, `${why} ${size} ${from} to ${to}`).toEqual([0, 0]);
          }
        }
      }
    }
  });

  it("asks for no frame from sixty working or idle bodies of the sidebar at rest", () => {
    const w = makeWorld();
    const engine = createBouilleEngine(w.env, BENDS);
    for (let i = 0; i < 60; i++) {
      const { node } = makeNode(0, i * 60, 36);
      engine.track(node);
      engine.update(node, { size: 36, state: i % 3 === 0 ? "working" : "done" });
      w.world.visibility.get(node.root)?.(true);
    }
    w.advance(1500);
    const { frameCount } = w.world;
    w.advance(400);
    expect(w.world.frameCount).toBe(frameCount);
  });
});

describe("on a phone", () => {
  const PHONE: BouilleRules = {
    restBlink: { minSize: 64, minMs: 8000, spanMs: 8000 },
    morph: true,
  };

  it("asks for no frame from thirty idle bouilles at rest", () => {
    const w = makeWorld();
    const engine = createBouilleEngine(w.env, PHONE);
    for (let i = 0; i < 30; i++) {
      const { node } = makeNode(0, i * 50, 40);
      engine.track(node);
      engine.update(node, { size: 40, state: i % 3 === 0 ? "error" : "idle" });
      w.world.visibility.get(node.root)?.(true);
    }
    w.advance(100);
    const frames = w.world.frameCount;
    expect(frames).toBeLessThanOrEqual(1);
    w.advance(120_000);
    expect(w.world.frameCount).toBe(frames);
  });

  it("schedules no frame and no timer for thirty small working or waiting bouilles", () => {
    const w = makeWorld();
    const engine = createBouilleEngine(w.env, PHONE);
    for (let i = 0; i < 30; i++) {
      const { node } = makeNode(0, i * 30, 24);
      engine.track(node);
      engine.update(node, { size: 24, state: i % 2 === 0 ? "working" : "waiting" });
      w.world.visibility.get(node.root)?.(true);
    }
    // The working bouilles settle their downward look first.
    w.advance(3000);
    const { frameCount } = w.world;
    w.advance(120_000);
    expect(w.world.frameCount).toBe(frameCount);
    expect(w.world.timerCount).toBe(0);
  });

  it("blinks an idle or error bouille rarely from 64 px, and never a done one", () => {
    for (const state of ["idle", "error"] as const) {
      const { advance, node } = setup(80, state, PHONE);
      const count = blinks(node, advance, 60_000);
      expect(count).toBeGreaterThanOrEqual(3);
      expect(count).toBeLessThanOrEqual(7);
    }
    const done = setup(80, "done", PHONE);
    expect(blinks(done.node, done.advance, 60_000)).toBe(0);
    const small = setup(48, "idle", PHONE);
    expect(blinks(small.node, small.advance, 60_000)).toBe(0);
  });

  it("springs the eyes to the new state, but not when the bouille first appears", () => {
    const { advance, node, engine, world } = setup(80, "working", PHONE);
    advance(100);
    expect(node.pose!.shapeScaleY).toBe(0);
    engine.update(node, { size: 80, state: "waiting" });
    advance(100);
    expect(node.pose!.shapeScaleY).not.toBe(0);
    advance(3000);
    expect(node.pose!.shapeScaleY).toBe(0);
    expect(node.pose!.shapeLift).toBe(0);
    world.reduced = true;
    world.changes.forEach((l) => l());
    engine.update(node, { size: 80, state: "working" });
    world.reduced = false;
    world.changes.forEach((l) => l());
    advance(100);
    expect(node.pose!.shapeScaleY).toBe(0);
  });
});
