import { BOUILLE_STATES, type BouilleState, EYE_SHAPES } from "./drawing.ts";

/**
 * One animation loop for every bouille on a screen, shared by the web and the mobile apps.
 *
 * Nothing runs at rest: a frame is requested only while a spring, blink, wink, squish or hop is in
 * flight, a plain timeout wakes the engine for the next blink or hop, and breathing repaints at
 * 20 fps. Hidden apps, off-screen bouilles and reduced motion run nothing at all.
 */

/** What a bouille looks like at one instant, in numbers each renderer draws its own way. */
export type BouillePose = {
  /** The body drifts less than the eyes (parallax), in drawing units. */
  bodyX: number;
  bodyY: number;
  eyesX: number;
  eyesY: number;
  eyeScaleX: number;
  eyeLScaleY: number;
  eyeRScaleY: number;
  cheeksScale: number;
  /** The happy arc replaces the open eyes. */
  joy: boolean;
  /** The whole drawing: lift in percent of its height, then scale. */
  lift: number;
  scaleX: number;
  scaleY: number;
  /** Eye shape mid-transition, to add to the state's `EYE_SHAPES` entry. Zero at rest. */
  shapeScaleY: number;
  shapeLift: number;
  /** The state the drawing is in. */
  state: BouilleState;
  /**
   * The body on its way between the poses of several states: the share of each, in the order of
   * `BOUILLE_STATES`. Null when it holds the pose of `state`.
   */
  outline: ReadonlyArray<number> | null;
  /** The whole drawing, in degrees. */
  tilt: number;
};

export const REST_POSE: BouillePose = {
  bodyX: 0,
  bodyY: 0,
  eyesX: 0,
  eyesY: 0,
  eyeScaleX: 1,
  eyeLScaleY: 1,
  eyeRScaleY: 1,
  cheeksScale: 1,
  joy: false,
  lift: 0,
  scaleX: 1,
  scaleY: 1,
  shapeScaleY: 0,
  shapeLift: 0,
  state: "idle",
  outline: null,
  tilt: 0,
};

const samePose = (a: BouillePose, b: BouillePose) =>
  (Object.keys(a) as Array<keyof BouillePose>).every((key) => a[key] === b[key]);

export type BouilleNode = {
  root: {
    getBoundingClientRect(): { left: number; top: number; width: number; height: number };
    addEventListener(type: "pointerenter" | "pointerleave" | "click", listener: () => void): void;
    removeEventListener(
      type: "pointerenter" | "pointerleave" | "click",
      listener: () => void,
    ): void;
  };
  /** Draws a pose; the engine skips a pose equal to the last one. */
  apply(pose: BouillePose): void;
  /** Back to the plain drawing of `state`. */
  clear(state: BouilleState): void;
};

export type BouilleRules = {
  /**
   * Idle and error bouilles blink only from `minSize` up, every `minMs` to `minMs + spanMs`.
   * Without it, an idle bouille blinks at the usual pace and an error one never does.
   */
  restBlink?: { minSize: number; minMs: number; spanMs: number };
  /** Springs the eyes from one state's shape to the next; the web draws the new one at once. */
  morph?: boolean;
  /**
   * Bends the body from one state's pose to the next, sways a large working one, and marks a task
   * that ends: a hop when it is done, a shake when it failed.
   */
  outline?: boolean;
};

export type BouilleEnv = {
  now(): number;
  requestFrame(callback: () => void): number;
  cancelFrame(id: number): void;
  setTimer(callback: () => void, ms: number): number;
  clearTimer(id: number): void;
  random(): number;
  reducedMotion(): boolean;
  hidden(): boolean;
  /** Each subscription returns its own unsubscribe. */
  onReducedMotionChange(listener: () => void): () => void;
  onVisibilityChange(listener: () => void): () => void;
  onPointerMove(listener: (x: number, y: number) => void): () => void;
  observeVisible(node: BouilleNode["root"], listener: (visible: boolean) => void): () => void;
};

const SPRING_STIFFNESS = 150;
const SPRING_DAMPING = 15;
const REST = 0.005;
const SPRING_STEP = 1 / 120;

// Gaze reach in drawing units, and how much of it the body takes (the eyes take the rest).
const GAZE_X = 3.2;
const GAZE_Y = 2.6;
const BODY_SHARE = 0.25;
const GAZE_SOFTNESS = 140;

const BLINK_MS = 140;
const WINK_MS = 400;
const SQUISH_MS = 500;
const HOP_MS = 450;
const JOY_MS = 900;
const SHAKE_MS = 480;
const SHAKE_DEGREES = 5;
const SWAY_PERIOD_MS = 1640;
const SWAY_STEP_MS = 33;
const WAIT_HOP_EVERY_MS = 4000;
const BREATH_PERIOD_MS = 3600;
const BREATH_STEP_MS = 50;
const WINK_CLICKS = 3;
const WINK_WINDOW_MS = 800;
/** At 32 px and below, blinking needs the mouse to have moved this recently. */
const SMALL_SIZE = 32;
const SMALL_MOUSE_WINDOW_MS = 1500;
const BREATH_MIN_SIZE = 48;
/** A blink that was due longer ago than this (off-screen, hidden tab) is dropped, not replayed. */
const STALE_MS = 500;

type Spring = { x: number; v: number };

const stepSpring = (spring: Spring, target: number, seconds: number) => {
  for (let left = seconds; left > 0; left -= SPRING_STEP) {
    const h = Math.min(left, SPRING_STEP);
    spring.v += (-SPRING_STIFFNESS * (spring.x - target) - SPRING_DAMPING * spring.v) * h;
    spring.x += spring.v * h;
  }
  if (Math.abs(spring.x - target) < REST && Math.abs(spring.v) < REST) {
    spring.x = target;
    spring.v = 0;
  }
};

const settled = (spring: Spring, target: number) => spring.x === target && spring.v === 0;

/** Position along `duration` from `start`, or null when not playing. */
const playing = (start: number, now: number, duration: number) => {
  if (start < 0 || now < start) return null;
  const p = (now - start) / duration;
  return p < 1 ? p : null;
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

type Keyframe = readonly [at: number, scaleX: number, scaleY: number, lift: number];
// The squish of the mockup: crush, stretch, settle.
const SQUISH: ReadonlyArray<Keyframe> = [
  [0, 1, 1, 0],
  [0.25, 1.14, 0.86, 0],
  [0.55, 0.94, 1.08, -6],
  [0.8, 1.03, 0.98, 0],
  [1, 1, 1, 0],
];

const sampleSquish = (p: number) => {
  const next = SQUISH.findIndex(([at]) => at >= p);
  const a = SQUISH[Math.max(0, next - 1)]!;
  const b = SQUISH[Math.max(0, next)]!;
  const t = b[0] === a[0] ? 1 : (p - a[0]) / (b[0] - a[0]);
  return { sx: lerp(a[1], b[1], t), sy: lerp(a[2], b[2], t), lift: lerp(a[3], b[3], t) };
};

type Instance = {
  node: BouilleNode;
  size: number;
  state: BouilleState;
  /** Blinks and hops need a recent mouse move at any size. */
  sleeps: boolean;
  visible: boolean;
  hover: boolean;
  gazeX: Spring;
  gazeY: Spring;
  targetX: number;
  targetY: number;
  hoverAmount: Spring;
  breath: Spring;
  blinkAt: number;
  blinkStart: number;
  winkStart: number;
  squishStart: number;
  hopStart: number;
  hopAt: number;
  joyUntil: number;
  joyShown: boolean;
  clicks: Array<number>;
  /** Centre of the root, measured once per frame that needs it. */
  centre: { x: number; y: number } | null;
  /** Offsets of the eye shape from the state's own, sprung back to zero. */
  shapeScaleY: Spring;
  shapeLift: Spring;
  /** The share of each state's pose in the body, in the order of `BOUILLE_STATES`. */
  outline: ReadonlyArray<Spring>;
  shakeStart: number;
  /** False until the first `update`: a bouille appears in its state without a transition. */
  placed: boolean;
  painted: BouillePose | null;
  stop: () => void;
};

const IDLE = BOUILLE_STATES.indexOf("idle");
const WORKING = BOUILLE_STATES.indexOf("working");

const atPose = (state: BouilleState): ReadonlyArray<Spring> =>
  BOUILLE_STATES.map((other) => ({ x: other === state ? 1 : 0, v: 0 }));

const outlineTarget = (inst: Instance, i: number) => (BOUILLE_STATES[i] === inst.state ? 1 : 0);

const breathing = (inst: Instance) =>
  inst.size >= BREATH_MIN_SIZE &&
  (inst.hover || inst.state === "working" || inst.state === "waiting");

export function createBouilleEngine(env: BouilleEnv, rules: BouilleRules = {}) {
  // Keyed by the root element: the node's parts object is rebuilt on every lookup.
  const instances = new Map<BouilleNode["root"], Instance>();
  let frameId = 0;
  let timerId = 0;
  let last = 0;
  let pointer: { x: number; y: number } | null = null;
  let lastMove = -Infinity;
  let pointerDirty = false;
  let detach: Array<() => void> = [];

  const restBlink = rules.restBlink;
  const resting = (inst: Instance) => inst.state === "idle" || inst.state === "error";
  const canBlink = (inst: Instance) => {
    if (inst.state === "done") return false;
    if (!resting(inst)) return true;
    return restBlink ? inst.size >= restBlink.minSize : inst.state === "idle";
  };
  const usualGap = () => 2000 + env.random() * 4000;
  const gap = (inst: Instance) =>
    restBlink && resting(inst) ? restBlink.minMs + env.random() * restBlink.spanMs : usualGap();
  const running = () => instances.size > 0 && !env.reducedMotion() && !env.hidden();

  const cancel = () => {
    if (frameId) env.cancelFrame(frameId);
    if (timerId) env.clearTimer(timerId);
    frameId = 0;
    timerId = 0;
  };

  const clear = (inst: Instance) => {
    inst.node.clear(inst.state);
    inst.joyShown = false;
    inst.painted = null;
    inst.shapeScaleY = { x: 0, v: 0 };
    inst.shapeLift = { x: 0, v: 0 };
    inst.outline = atPose(inst.state);
  };

  const swaying = (inst: Instance) =>
    rules.outline === true && inst.state === "working" && breathing(inst);

  const outlineOf = (inst: Instance, now: number) => {
    const settledPose = inst.outline.every((spring, i) => settled(spring, outlineTarget(inst, i)));
    if (settledPose && !swaying(inst)) return null;
    const shares = inst.outline.map((spring) => spring.x);
    // A large working body leans in and back: part of its pose goes back to the idle one.
    const lean = 0.5 + 0.5 * Math.cos((2 * Math.PI * now) / SWAY_PERIOD_MS);
    const back =
      inst.size >= BREATH_MIN_SIZE
        ? shares[WORKING]! * inst.breath.x * lean * lean * (3 - 2 * lean)
        : 0;
    shares[IDLE]! += back;
    shares[WORKING]! -= back;
    return shares;
  };

  const retarget = (inst: Instance) => {
    if (inst.state === "working") {
      // A busy bot looks down and away from the cursor.
      inst.targetX = -0.5 * GAZE_X;
      inst.targetY = 0.6 * GAZE_Y;
      return;
    }
    if (!pointer) {
      inst.targetX = 0;
      inst.targetY = 0;
      return;
    }
    if (!inst.centre) return;
    const dx = pointer.x - inst.centre.x;
    const dy = pointer.y - inst.centre.y;
    const k = 1 / (Math.hypot(dx, dy) + GAZE_SOFTNESS);
    inst.targetX = Math.max(-1, Math.min(1, dx * k)) * GAZE_X;
    inst.targetY = Math.max(-1, Math.min(1, dy * k)) * GAZE_Y;
  };

  // A small bouille, or one that sleeps, stays still until the mouse has moved.
  const awake = (inst: Instance, now: number) =>
    (!inst.sleeps && inst.size > SMALL_SIZE) || now - lastMove < SMALL_MOUSE_WINDOW_MS;

  const stepEvents = (inst: Instance, now: number) => {
    if (now >= inst.blinkAt) {
      const fresh = now - inst.blinkAt < STALE_MS;
      if (fresh && awake(inst, now) && canBlink(inst)) inst.blinkStart = now;
      inst.blinkAt = now + gap(inst);
    }
    if (inst.state === "waiting" && now >= inst.hopAt) {
      if (now - inst.hopAt < STALE_MS && awake(inst, now)) inst.hopStart = now;
      inst.hopAt = now + WAIT_HOP_EVERY_MS;
    }
  };

  const moving = (inst: Instance, now: number) =>
    !settled(inst.gazeX, inst.targetX) ||
    !settled(inst.gazeY, inst.targetY) ||
    !settled(inst.hoverAmount, inst.hover ? 1 : 0) ||
    !settled(inst.breath, breathing(inst) ? 1 : 0) ||
    !settled(inst.shapeScaleY, 0) ||
    !settled(inst.shapeLift, 0) ||
    inst.outline.some((spring, i) => !settled(spring, outlineTarget(inst, i))) ||
    playing(inst.shakeStart, now, SHAKE_MS) !== null ||
    playing(inst.blinkStart, now, BLINK_MS) !== null ||
    playing(inst.winkStart, now, WINK_MS) !== null ||
    playing(inst.squishStart, now, SQUISH_MS) !== null ||
    playing(inst.hopStart, now, HOP_MS) !== null ||
    inst.joyShown ||
    now < inst.joyUntil;

  const paint = (inst: Instance, now: number) => {
    const gx = inst.gazeX.x;
    const gy = inst.gazeY.x;
    const eyeShare = 1 - BODY_SHARE;
    const hover = inst.hoverAmount.x;
    const shut = (p: number | null) => (p === null ? 1 : 1 - 0.92 * Math.sin(Math.PI * p));
    const widen = 1 + 0.12 * hover;
    const blink = shut(playing(inst.blinkStart, now, BLINK_MS));
    const wink = shut(playing(inst.winkStart, now, WINK_MS));
    const joy = now < inst.joyUntil;
    inst.joyShown = joy;

    const squishP = playing(inst.squishStart, now, SQUISH_MS);
    const squish = squishP === null ? { sx: 1, sy: 1, lift: 0 } : sampleSquish(squishP);
    const hopP = playing(inst.hopStart, now, HOP_MS);
    const hop = hopP === null ? 0 : -12 * Math.sin(Math.PI * hopP);
    const breathe = 1 + 0.02 * inst.breath.x * Math.sin((2 * Math.PI * now) / BREATH_PERIOD_MS);
    const grow = 1 + 0.06 * hover;
    const shakeP = playing(inst.shakeStart, now, SHAKE_MS);
    const pose: BouillePose = {
      bodyX: BODY_SHARE * gx,
      bodyY: BODY_SHARE * gy,
      eyesX: eyeShare * gx,
      eyesY: eyeShare * gy,
      eyeScaleX: widen,
      eyeLScaleY: widen * blink,
      eyeRScaleY: widen * blink * wink,
      cheeksScale: 1 + 0.2 * hover,
      joy,
      lift: squish.lift + hop,
      scaleX: squish.sx * grow,
      scaleY: squish.sy * grow * breathe,
      shapeScaleY: inst.shapeScaleY.x,
      shapeLift: inst.shapeLift.x,
      state: inst.state,
      outline: outlineOf(inst, now),
      tilt: shakeP === null ? 0 : SHAKE_DEGREES * Math.sin(6 * Math.PI * shakeP) * (1 - shakeP),
    };
    if (inst.painted && samePose(inst.painted, pose)) return;
    inst.painted = pose;
    inst.node.apply(pose);
  };

  const schedule = () => {
    cancel();
    if (!running()) return;
    const now = env.now();
    last = now;
    let needsFrame = false;
    let wakeAt = Infinity;
    for (const inst of instances.values()) {
      if (!inst.visible) continue;
      if (pointerDirty || moving(inst, now)) needsFrame = true;
      if (breathing(inst)) {
        wakeAt = Math.min(wakeAt, now + (swaying(inst) ? SWAY_STEP_MS : BREATH_STEP_MS));
      }
      // A bouille that cannot stir (small, no pointer) would wake the engine for nothing.
      if (!awake(inst, now)) continue;
      if (canBlink(inst)) wakeAt = Math.min(wakeAt, inst.blinkAt);
      if (inst.state === "waiting") wakeAt = Math.min(wakeAt, inst.hopAt);
    }
    if (needsFrame) frameId = env.requestFrame(tick);
    else if (wakeAt < Infinity) timerId = env.setTimer(tick, Math.max(0, wakeAt - now));
  };

  function tick() {
    frameId = 0;
    timerId = 0;
    if (!running()) return;
    const now = env.now();
    const seconds = Math.min(now - last, 100) / 1000;
    // Every layout read comes before any style write.
    if (pointerDirty) {
      for (const inst of instances.values()) {
        if (!inst.visible) continue;
        const rect = inst.node.root.getBoundingClientRect();
        inst.centre = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }
    }
    for (const inst of instances.values()) {
      if (!inst.visible) continue;
      stepEvents(inst, now);
      if (pointerDirty) retarget(inst);
      stepSpring(inst.gazeX, inst.targetX, seconds);
      stepSpring(inst.gazeY, inst.targetY, seconds);
      stepSpring(inst.hoverAmount, inst.hover ? 1 : 0, seconds);
      stepSpring(inst.breath, breathing(inst) ? 1 : 0, seconds);
      stepSpring(inst.shapeScaleY, 0, seconds);
      stepSpring(inst.shapeLift, 0, seconds);
      inst.outline.forEach((spring, i) => {
        const target = outlineTarget(inst, i);
        if (!settled(spring, target)) stepSpring(spring, target, seconds);
      });
      paint(inst, now);
    }
    pointerDirty = false;
    schedule();
  }

  // A frame already queued will pick the change up.
  const wake = () => {
    if (!frameId) schedule();
  };

  const onMove = (x: number, y: number) => {
    if (env.reducedMotion()) return;
    pointer = { x, y };
    lastMove = env.now();
    pointerDirty = true;
    wake();
  };

  const onSettingsChange = () => {
    if (env.reducedMotion()) {
      cancel();
      for (const inst of instances.values()) clear(inst);
    } else {
      pointerDirty = true;
      schedule();
    }
  };

  const attach = () => {
    detach = [
      env.onPointerMove(onMove),
      env.onReducedMotionChange(onSettingsChange),
      env.onVisibilityChange(onSettingsChange),
    ];
  };

  return {
    /** Starts animating a bouille; call the returned function to stop. */
    track(node: BouilleNode) {
      if (instances.size === 0) attach();
      const hoverTo = (hover: boolean) => () => {
        if (env.reducedMotion() || inst.sleeps) return;
        inst.hover = hover;
        wake();
      };
      const enter = hoverTo(true);
      const leave = hoverTo(false);
      const click = () => {
        if (env.reducedMotion() || inst.sleeps) return;
        const now = env.now();
        inst.squishStart = now;
        inst.joyUntil = now + JOY_MS;
        inst.clicks = [...inst.clicks.filter((at) => now - at < WINK_WINDOW_MS), now];
        if (inst.clicks.length >= WINK_CLICKS) {
          inst.winkStart = now;
          inst.clicks = [];
        }
        wake();
      };
      let stopObserving = () => {};
      const inst: Instance = {
        node,
        size: 0,
        state: "idle",
        sleeps: false,
        visible: false,
        hover: false,
        gazeX: { x: 0, v: 0 },
        gazeY: { x: 0, v: 0 },
        targetX: 0,
        targetY: 0,
        hoverAmount: { x: 0, v: 0 },
        breath: { x: 0, v: 0 },
        blinkAt: env.now() + usualGap(),
        blinkStart: -1,
        winkStart: -1,
        squishStart: -1,
        hopStart: -1,
        hopAt: env.now() + WAIT_HOP_EVERY_MS,
        joyUntil: -1,
        joyShown: false,
        clicks: [],
        centre: null,
        shapeScaleY: { x: 0, v: 0 },
        shapeLift: { x: 0, v: 0 },
        outline: atPose("idle"),
        shakeStart: -1,
        placed: false,
        painted: null,
        stop: () => {
          stopObserving();
          node.root.removeEventListener("pointerenter", enter);
          node.root.removeEventListener("pointerleave", leave);
          node.root.removeEventListener("click", click);
          clear(inst);
          instances.delete(node.root);
          if (instances.size === 0) {
            cancel();
            for (const off of detach) off();
            detach = [];
          }
        },
      };
      instances.set(node.root, inst);
      pointerDirty = true;
      stopObserving = env.observeVisible(node.root, (visible) => {
        inst.visible = visible;
        if (visible) pointerDirty = true;
        wake();
      });
      node.root.addEventListener("pointerenter", enter);
      node.root.addEventListener("pointerleave", leave);
      node.root.addEventListener("click", click);
      return inst.stop;
    },
    /** A state that lasts one render never plays: the first hop is a full interval away. */
    update(
      node: Pick<BouilleNode, "root">,
      options: { size: number; state: BouilleState; sleeps?: boolean },
    ) {
      const inst = instances.get(node.root);
      if (!inst) return;
      if (options.state === "waiting" && inst.state !== "waiting") {
        inst.hopAt = env.now() + WAIT_HOP_EVERY_MS;
      }
      const from = inst.state;
      const changed = from !== options.state;
      const plays = changed && inst.placed && inst.visible && running();
      inst.placed = true;
      inst.size = options.size;
      inst.sleeps = options.sleeps ?? false;
      inst.state = options.state;
      if (plays && rules.morph) {
        const to = EYE_SHAPES[options.state];
        inst.shapeScaleY.x += EYE_SHAPES[from].scaleY - to.scaleY;
        inst.shapeLift.x += EYE_SHAPES[from].lift - to.lift;
      }
      // A small body changes at once: the bend would not be seen.
      const bends = plays && rules.outline === true && inst.size > SMALL_SIZE;
      if (bends) {
        const now = env.now();
        if (options.state === "done") inst.hopStart = now;
        if (options.state === "error") inst.shakeStart = now;
      } else if (changed) {
        inst.outline = atPose(options.state);
      }
      // The new state is drawn with this render: start the transition from the old one at once.
      if (bends || (plays && rules.morph)) paint(inst, env.now());
      pointerDirty = true;
      wake();
    },
  };
}

export type BouilleEngine = ReturnType<typeof createBouilleEngine>;
