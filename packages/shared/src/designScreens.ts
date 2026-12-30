/**
 * Going from screen to screen: which elements of a page are its screens, what a tap on a linked
 * element opens, and where a trial of the page is. Nothing here draws, so every app tries a page the
 * same way.
 */
import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";

import { holdsDesignStates, isDesignCopy } from "./designCopies.ts";

export const DESIGN_TRANSITIONS = ["none", "fade", "slide"] as const;
const DESIGN_DIRECTIONS = ["left", "right", "up", "down"] as const;
export type DesignTransition = (typeof DESIGN_TRANSITIONS)[number];
export type DesignDirection = (typeof DESIGN_DIRECTIONS)[number];

/** How one screen takes the place of another. */
export interface DesignMove {
  readonly transition: DesignTransition;
  /** In milliseconds. */
  readonly duration: number;
  /** Where the new screen slides to. */
  readonly direction: DesignDirection;
}
export interface DesignLink extends DesignMove {
  readonly to: string;
}

/** What a link does that says only where it goes. */
const PLAIN: DesignMove = { transition: "none", duration: 300, direction: "left" };

/** The link of an element, with all it leaves out, or null. */
export function designLinkOf({ link }: DesignProps): DesignLink | null {
  if (typeof link !== "object" || link === null || Array.isArray(link)) return null;
  const { to, transition, duration, direction } = link as DesignProps;
  if (typeof to !== "string") return null;
  return {
    to,
    // What a newer version may have added is not known here.
    transition: DESIGN_TRANSITIONS.find((each) => each === transition) ?? PLAIN.transition,
    duration: typeof duration === "number" ? duration : PLAIN.duration,
    direction: DESIGN_DIRECTIONS.find((each) => each === direction) ?? PLAIN.direction,
  };
}

/** Settings whose link opens what `target` says instead, and none where it says null. */
export function relinkedDesignProps(
  props: DesignProps,
  target: (to: string) => string | null,
): DesignProps {
  const link = designLinkOf(props);
  const to = link === null ? null : target(link.to);
  if (link === null || to === link.to) return props;
  const { link: said, ...rest } = props;
  return to === null
    ? rest
    : { ...rest, link: { ...(said as DesignProps), to: DesignElementId.make(to) } };
}

/** Whether what a page holds is a screen: a frame, or a copy of one. */
export const isDesignScreen = (element: DesignElement): boolean =>
  (element.type === "frame" || isDesignCopy(element)) && !holdsDesignStates(element);

/** The screen a trial opens first, among all of the page, in their order. */
export function startScreen(
  page: DesignElement | undefined,
  screens: ReadonlyArray<DesignElement>,
): DesignElement | undefined {
  return screens.find(({ id }) => id === page?.props.start) ?? screens[0];
}

interface Step {
  readonly screen: string;
  /** How it was opened, for the way back. */
  readonly by: DesignMove;
}
/** Where a trial is. */
export interface DesignTrial {
  /** The screens that were gone through. The last one is shown. */
  readonly path: readonly [Step, ...ReadonlyArray<Step>];
  /** What was shown before, while it leaves. Null when the screen is simply there. */
  readonly leaving: (DesignMove & { readonly screen: string }) | null;
  /** How often the screen changed, to tell one time it is shown from another. */
  readonly turn: number;
}

export const startTrial = (screen: string, turn = 0): DesignTrial => ({
  path: [{ screen, by: PLAIN }],
  leaving: null,
  turn,
});

export const shownScreen = ({ path }: DesignTrial): string => path.at(-1)!.screen;
/** The screen that going back shows. */
export const screenBefore = ({ path }: DesignTrial): string | null => path.at(-2)?.screen ?? null;

export function openScreen(trial: DesignTrial, { to, ...by }: DesignLink): DesignTrial {
  const screen = shownScreen(trial);
  if (to === screen) return trial;
  return {
    path: [...trial.path, { screen: to, by }],
    leaving: { ...by, screen },
    turn: trial.turn + 1,
  };
}

const BACK: Readonly<Record<DesignDirection, DesignDirection>> = {
  left: "right",
  right: "left",
  up: "down",
  down: "up",
};
/** The screen before, which comes back the other way. */
export function goBack(trial: DesignTrial): DesignTrial {
  const [first, ...others] = trial.path;
  const last = others.at(-1);
  if (last === undefined) return trial;
  return {
    path: [first, ...others.slice(0, -1)],
    leaving: { ...last.by, direction: BACK[last.by.direction], screen: last.screen },
    turn: trial.turn + 1,
  };
}

/**
 * The trial among the screens that are there now: someone else may delete one meanwhile. Null when
 * there is none left.
 */
export function trialAmong(
  trial: DesignTrial,
  screens: ReadonlyArray<DesignElement>,
  start: DesignElement | undefined,
): DesignTrial | null {
  if (start === undefined) return null;
  const isThere = (id: string) => screens.some((screen) => screen.id === id);
  const leaving = trial.leaving !== null && isThere(trial.leaving.screen) ? trial.leaving : null;
  if (trial.path.every(({ screen }) => isThere(screen))) {
    return leaving === trial.leaving ? trial : { ...trial, leaving };
  }
  const [first, ...others] = trial.path
    .filter(({ screen }) => isThere(screen))
    .filter(({ screen }, at, left) => screen !== left[at - 1]?.screen);
  if (first === undefined) return startTrial(start.id, trial.turn);
  const path = [first, ...others] as const;
  return path.at(-1)!.screen === shownScreen(trial)
    ? { ...trial, path, leaving }
    : { path, leaving: null, turn: trial.turn };
}
