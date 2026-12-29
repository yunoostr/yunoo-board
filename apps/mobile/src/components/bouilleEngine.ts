import type { BouilleState } from "@yunoo/client-runtime/bouille/drawing";
import {
  type BouilleEnv,
  type BouilleNode,
  type BouillePose,
  type BouilleRules,
  REST_POSE,
  createBouilleEngine,
} from "@yunoo/client-runtime/bouille/engine";
import { blendedAnchors, blendedBody, type BodyPaths } from "@yunoo/client-runtime/bouille/figure";
import type { BouilleForm } from "@yunoo/client-runtime/bouille/forms";
import { AccessibilityInfo, AppState } from "react-native";
import type { SharedValue } from "react-native-reanimated";

/** The columns of a transform, as `react-native-svg` takes them. */
export type Matrix = [number, number, number, number, number, number];

// A phone has no pointer, so nothing follows a cursor; a resting bouille blinks rarely, and only
// where the blink can be seen.
const RULES: BouilleRules = {
  restBlink: { minSize: 64, minMs: 8000, spanMs: 8000 },
  outline: true,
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

/** What bends with the mood: a body, and an accessory that stays on its eyes or on its head. */
type BendingFigure = {
  /** The bot it draws. */
  identity: string;
  form: BouilleForm;
  accessoryAnchor: "eyes" | "head";
  /** How much of the head's tilt the accessory takes. */
  accessoryTurn: number;
};

const sameFigure = (a: BendingFigure, b: BendingFigure) =>
  a.identity === b.identity &&
  a.form === b.form &&
  a.accessoryAnchor === b.accessoryAnchor &&
  a.accessoryTurn === b.accessoryTurn;

/**
 * The body between the poses of several moods, and how far the face and the accessory are from
 * where the drawing of the mood puts them.
 */
export type BouilleBend = BodyPaths & { face: Matrix; accessory: Matrix };

const bendOf = (
  { form, accessoryAnchor, accessoryTurn }: BendingFigure,
  outline: NonNullable<BouillePose["outline"]>,
  state: BouillePose["state"],
): BouilleBend => {
  const { eyes, head } = blendedAnchors(form, outline, state);
  const face: Matrix = [1, 0, 0, 1, eyes.x, eyes.y];
  const body = blendedBody(form, outline);
  if (accessoryAnchor === "eyes") return { ...body, face, accessory: face };
  // The hat goes where the head went, and turns with it around its own place.
  const angle = (head.tilt * accessoryTurn * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const { x, y } = head.pivot;
  const accessory: Matrix = [
    cos,
    sin,
    -sin,
    cos,
    head.x + x - cos * x + sin * y,
    head.y + y - sin * x - cos * y,
  ];
  return { ...body, face, accessory };
};

type NativeBouille = {
  /** Another bot or another figure starts over in its mood; the same one changes mood. */
  show(figure: BendingFigure, options: { size: number; state: BouilleState }): void;
  stop(): void;
  /** The list showing the bouille says whether it is on screen. */
  setVisible(visible: boolean): void;
  /** A tap on the drawing. */
  press(): void;
};

/**
 * A bouille drawn through shared values: the engine writes each frame there, the drawing reads it.
 * `bend` is null at rest, where the drawing holds the pose of its mood by itself.
 */
export const createNativeBouille = (
  pose: SharedValue<BouillePose>,
  bend: SharedValue<BouilleBend | null>,
  visible: boolean,
): NativeBouille => {
  const taps = new Set<() => void>();
  const visibility: Visibility = { visible, listener: null };
  let shown: BendingFigure | null = null;
  let stopTracking = () => {};
  let bent = false;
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
  const straighten = () => {
    if (bent) bend.set(null);
    bent = false;
  };
  const node: BouilleNode = {
    root,
    apply: (next) => {
      pose.set(next);
      if (shown === null || next.outline === null) {
        straighten();
      } else {
        bent = true;
        bend.set(bendOf(shown, next.outline, next.state));
      }
    },
    clear: () => {
      pose.set(REST_POSE);
      straighten();
    },
  };
  const stop = () => {
    stopTracking();
    shown = null;
  };
  return {
    show: (figure, options) => {
      if (shown === null || !sameFigure(shown, figure)) {
        stop();
        shown = figure;
        stopTracking = bouilleEngine.track(node);
      }
      bouilleEngine.update(node, options);
    },
    stop,
    setVisible: (visible) => {
      visibility.visible = visible;
      visibility.listener?.(visible);
    },
    press: () => {
      for (const listener of taps) listener();
    },
  };
};
