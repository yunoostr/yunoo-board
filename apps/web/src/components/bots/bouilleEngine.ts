import {
  type BouilleEnv,
  type BouilleNode,
  type BouillePose,
  createBouilleEngine,
} from "@yunoo/client-runtime/bouille/engine";

type Styled = { style: { transform: string; opacity: string } };

/** The drawing's `data-part` elements, as `bouilleParts` finds them. */
export type BouilleParts = {
  root: BouilleNode["root"] & Styled;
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

export const domNode = (parts: BouilleParts): BouilleNode => {
  const { root, body, eyes, eyeL, eyeR, cheeks, open, joy } = parts;
  const painted = new Map<Styled, string>();
  let joyShown = false;
  const put = (part: Styled, value: string) => {
    if (painted.get(part) === value) return;
    painted.set(part, value);
    part.style.transform = value;
  };
  return {
    root,
    apply: (pose: BouillePose) => {
      put(body, `translate(${pose.bodyX}px, ${pose.bodyY}px)`);
      put(eyes, `translate(${pose.eyesX}px, ${pose.eyesY}px)`);
      put(eyeL, `scale(${pose.eyeScaleX}, ${pose.eyeLScaleY})`);
      put(eyeR, `scale(${pose.eyeScaleX}, ${pose.eyeRScaleY})`);
      for (const cheek of cheeks) put(cheek, `scale(${pose.cheeksScale})`);
      if (pose.joy !== joyShown) {
        for (const part of open) part.style.opacity = pose.joy ? "0" : "";
        for (const part of joy) part.style.opacity = pose.joy ? "1" : "";
        joyShown = pose.joy;
      }
      put(root, `translateY(${pose.lift}%) scale(${pose.scaleX}, ${pose.scaleY})`);
    },
    clear: () => {
      for (const part of [root, body, eyes, eyeL, eyeR]) part.style.transform = "";
      for (const part of [...cheeks, ...open, ...joy]) {
        part.style.transform = "";
        part.style.opacity = "";
      }
      joyShown = false;
      painted.clear();
    },
  };
};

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
