import type { BouilleState } from "./Bouille";

/**
 * One animation loop for every bouille on the page.
 *
 * Nothing runs at rest: a frame is requested only while a spring, blink, wink, squish or hop is in
 * flight, a plain timeout wakes the engine for the next blink or hop, and breathing repaints at
 * 20 fps. Hidden tabs, off-screen bouilles and `prefers-reduced-motion` run nothing at all.
 */

type Styled = { style: { transform: string; opacity: string } };

export type BouilleNode = {
  root: Styled & {
    getBoundingClientRect(): { left: number; top: number; width: number; height: number };
    addEventListener(type: "pointerenter" | "pointerleave" | "click", listener: () => void): void;
    removeEventListener(
      type: "pointerenter" | "pointerleave" | "click",
      listener: () => void,
    ): void;
  };
  /** Everything but the badge: it drifts less than the eyes (parallax). */
  body: Styled;
  eyes: Styled;
  eyeL: Styled;
  eyeR: Styled;
  cheeks: ReadonlyArray<Styled>;
  /** The open-eye drawing and the happy arc that replaces it on a click. */
  open: ReadonlyArray<Styled>;
  joy: ReadonlyArray<Styled>;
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
  painted: Map<object, string>;
  stop: () => void;
};

const blinkable = (inst: Instance) => inst.state !== "done" && inst.state !== "error";
const breathing = (inst: Instance) =>
  inst.size >= BREATH_MIN_SIZE &&
  (inst.hover || inst.state === "working" || inst.state === "waiting");

export function createBouilleEngine(env: BouilleEnv) {
  // Keyed by the root element: the node's parts object is rebuilt on every lookup.
  const instances = new Map<BouilleNode["root"], Instance>();
  let frameId = 0;
  let timerId = 0;
  let last = 0;
  let pointer: { x: number; y: number } | null = null;
  let lastMove = -Infinity;
  let pointerDirty = false;
  let detach: Array<() => void> = [];

  const gap = () => 2000 + env.random() * 4000;
  const running = () => instances.size > 0 && !env.reducedMotion() && !env.hidden();

  const cancel = () => {
    if (frameId) env.cancelFrame(frameId);
    if (timerId) env.clearTimer(timerId);
    frameId = 0;
    timerId = 0;
  };

  const clear = (inst: Instance) => {
    const { node } = inst;
    for (const part of [node.root, node.body, node.eyes, node.eyeL, node.eyeR]) {
      part.style.transform = "";
    }
    for (const part of [...node.cheeks, ...node.open, ...node.joy]) {
      part.style.transform = "";
      part.style.opacity = "";
    }
    inst.joyShown = false;
    inst.painted.clear();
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
      if (fresh && awake(inst, now) && blinkable(inst)) inst.blinkStart = now;
      inst.blinkAt = now + gap();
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
    playing(inst.blinkStart, now, BLINK_MS) !== null ||
    playing(inst.winkStart, now, WINK_MS) !== null ||
    playing(inst.squishStart, now, SQUISH_MS) !== null ||
    playing(inst.hopStart, now, HOP_MS) !== null ||
    inst.joyShown ||
    now < inst.joyUntil;

  const put = (inst: Instance, part: Styled, value: string) => {
    if (inst.painted.get(part) === value) return;
    inst.painted.set(part, value);
    part.style.transform = value;
  };

  const paint = (inst: Instance, now: number) => {
    const { node } = inst;
    const gx = inst.gazeX.x;
    const gy = inst.gazeY.x;
    put(inst, node.body, `translate(${BODY_SHARE * gx}px, ${BODY_SHARE * gy}px)`);
    const eyeShare = 1 - BODY_SHARE;
    put(inst, node.eyes, `translate(${eyeShare * gx}px, ${eyeShare * gy}px)`);

    const hover = inst.hoverAmount.x;
    const blinkP = playing(inst.blinkStart, now, BLINK_MS);
    const winkP = playing(inst.winkStart, now, WINK_MS);
    const shut = (p: number | null) => (p === null ? 1 : 1 - 0.92 * Math.sin(Math.PI * p));
    const widen = 1 + 0.12 * hover;
    const blink = shut(blinkP);
    put(inst, node.eyeL, `scale(${widen}, ${widen * blink})`);
    put(inst, node.eyeR, `scale(${widen}, ${widen * blink * shut(winkP)})`);
    for (const cheek of node.cheeks) put(inst, cheek, `scale(${1 + 0.2 * hover})`);

    const joy = now < inst.joyUntil;
    if (joy !== inst.joyShown) {
      for (const part of node.open) part.style.opacity = joy ? "0" : "";
      for (const part of node.joy) part.style.opacity = joy ? "1" : "";
      inst.joyShown = joy;
    }

    const squishP = playing(inst.squishStart, now, SQUISH_MS);
    const squish = squishP === null ? { sx: 1, sy: 1, lift: 0 } : sampleSquish(squishP);
    const hopP = playing(inst.hopStart, now, HOP_MS);
    const hop = hopP === null ? 0 : -12 * Math.sin(Math.PI * hopP);
    const breathe = 1 + 0.02 * inst.breath.x * Math.sin((2 * Math.PI * now) / BREATH_PERIOD_MS);
    const grow = 1 + 0.06 * hover;
    put(
      inst,
      node.root,
      `translateY(${squish.lift + hop}%) scale(${squish.sx * grow}, ${squish.sy * grow * breathe})`,
    );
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
      if (breathing(inst)) wakeAt = Math.min(wakeAt, now + BREATH_STEP_MS);
      wakeAt = Math.min(wakeAt, inst.blinkAt);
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
      const stopObserving = env.observeVisible(node.root, (visible) => {
        inst.visible = visible;
        if (visible) pointerDirty = true;
        wake();
      });
      node.root.addEventListener("pointerenter", enter);
      node.root.addEventListener("pointerleave", leave);
      node.root.addEventListener("click", click);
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
        blinkAt: env.now() + gap(),
        blinkStart: -1,
        winkStart: -1,
        squishStart: -1,
        hopStart: -1,
        hopAt: env.now() + WAIT_HOP_EVERY_MS,
        joyUntil: -1,
        joyShown: false,
        clicks: [],
        centre: null,
        painted: new Map(),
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
      return inst.stop;
    },
    /** A state that lasts one render never plays: the first hop is a full interval away. */
    update(node: BouilleNode, options: { size: number; state: BouilleState; sleeps?: boolean }) {
      const inst = instances.get(node.root);
      if (!inst) return;
      if (options.state === "waiting" && inst.state !== "waiting") {
        inst.hopAt = env.now() + WAIT_HOP_EVERY_MS;
      }
      inst.size = options.size;
      inst.sleeps = options.sleeps ?? false;
      inst.state = options.state;
      pointerDirty = true;
      wake();
    },
  };
}

export type BouilleEngine = ReturnType<typeof createBouilleEngine>;

const reducedQuery = () => window.matchMedia("(prefers-reduced-motion: reduce)");

const listen = <T extends EventTarget>(
  target: T,
  type: string,
  listener: (event: Event) => void,
) => {
  target.addEventListener(type, listener, { passive: true });
  return () => target.removeEventListener(type, listener);
};

let observer: IntersectionObserver | null = null;
const observed = new Map<Element, (visible: boolean) => void>();

const browserEnv: BouilleEnv = {
  now: () => performance.now(),
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
  setTimer: (callback, ms) => window.setTimeout(callback, ms),
  clearTimer: (id) => window.clearTimeout(id),
  random: () => Math.random(),
  reducedMotion: () => reducedQuery().matches,
  hidden: () => document.hidden,
  onReducedMotionChange: (listener) => listen(reducedQuery(), "change", listener),
  onVisibilityChange: (listener) => listen(document, "visibilitychange", listener),
  onPointerMove: (listener) =>
    listen(window, "pointermove", (event) => {
      if (event instanceof PointerEvent) listener(event.clientX, event.clientY);
    }),
  observeVisible: (root, listener) => {
    if (!(root instanceof Element)) return () => {};
    observer ??= new IntersectionObserver((entries) => {
      for (const entry of entries) observed.get(entry.target)?.(entry.isIntersecting);
    });
    observed.set(root, listener);
    observer.observe(root);
    return () => {
      observer?.unobserve(root);
      observed.delete(root);
    };
  },
};

export const bouilleEngine = createBouilleEngine(browserEnv);
