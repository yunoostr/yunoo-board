import {
  type BouilleEnv,
  type BouilleNode,
  type BouillePose,
  type BouilleRules,
  REST_POSE,
  createBouilleEngine,
} from "@yunoo/client-runtime/bouille/engine";
import { AccessibilityInfo, AppState } from "react-native";
import type { SharedValue } from "react-native-reanimated";

// A phone has no pointer, so nothing follows a cursor; a resting bouille blinks rarely, and only
// where the blink can be seen.
const RULES: BouilleRules = {
  restBlink: { minSize: 64, minMs: 8000, spanMs: 8000 },
  morph: true,
};

// Reduced motion is assumed until the system answers, so no bouille moves in the meantime.
let reducedMotion = true;

const subscribeReducedMotion = (listener: () => void) => {
  let live = true;
  void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
    if (!live) return;
    reducedMotion = enabled;
    listener();
  });
  const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
    reducedMotion = enabled;
    listener();
  });
  return () => {
    live = false;
    reducedMotion = true;
    subscription.remove();
  };
};

type Visibility = { visible: boolean; listener: ((visible: boolean) => void) | null };
const visibilities = new WeakMap<BouilleNode["root"], Visibility>();

const nativeEnv: BouilleEnv = {
  now: () => performance.now(),
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (id) => cancelAnimationFrame(id),
  setTimer: (callback, ms) => Number(setTimeout(callback, ms)),
  clearTimer: (id) => clearTimeout(id),
  random: () => Math.random(),
  reducedMotion: () => reducedMotion,
  hidden: () => AppState.currentState === "background" || AppState.currentState === "inactive",
  onReducedMotionChange: subscribeReducedMotion,
  onVisibilityChange: (listener) => {
    const subscription = AppState.addEventListener("change", listener);
    return () => subscription.remove();
  },
  onPointerMove: () => () => {},
  observeVisible: (root, listener) => {
    const visibility = visibilities.get(root);
    if (!visibility) return () => {};
    visibility.listener = listener;
    listener(visibility.visible);
    return () => {
      visibility.listener = null;
    };
  },
};

export const bouilleEngine = createBouilleEngine(nativeEnv, RULES);

export type NativeBouille = {
  node: BouilleNode;
  /** The list showing the bouille says whether it is on screen. */
  setVisible(visible: boolean): void;
  /** A tap on the drawing. */
  press(): void;
};

/** A bouille drawn through `pose`: the engine writes each frame there, the drawing reads it. */
export const createNativeBouille = (pose: SharedValue<BouillePose>, visible: boolean) => {
  const taps = new Set<() => void>();
  const visibility: Visibility = { visible, listener: null };
  const root: BouilleNode["root"] = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    addEventListener: (type, listener) => {
      if (type === "click") taps.add(listener);
    },
    removeEventListener: (type, listener) => {
      if (type === "click") taps.delete(listener);
    },
  };
  visibilities.set(root, visibility);
  const native: NativeBouille = {
    node: {
      root,
      apply: (next) => pose.set(next),
      clear: () => pose.set(REST_POSE),
    },
    setVisible: (visible) => {
      visibility.visible = visible;
      visibility.listener?.(visible);
    },
    press: () => {
      for (const listener of taps) listener();
    },
  };
  return native;
};
