/** Where the text of a request stands in the conversation, in points. */
export interface ReadingView {
  /** How tall the text is. 0 until it is laid out. */
  readonly height: number;
  /** The room between the header and the answers. */
  readonly room: number;
  /** What is left to scroll before the text ends. Below 0 once its end is higher than the answers. */
  readonly below: number;
}

/** How far a text was on screen from its beginning, with nothing skipped on the way. */
export interface Seen {
  readonly upTo: number;
  /** How tall the text was then. */
  readonly height: number;
}

export const NOTHING_SEEN: Seen = { upTo: 0, height: 0 };

/** The empty room around a text: missing no more than this at either end misses none of it. */
const EDGE = 8;

/** Past this many screens a second, what goes by was not on screen long enough to be seen. */
const FASTEST = 4;

/**
 * Adds what is on screen to what was seen, only when the two touch: jumping to the end of a long
 * text leaves the middle unseen. A text laid out anew keeps no more than what surely was seen.
 */
export function seeMore(seen: Seen, view: ReadingView): Seen {
  if (view.height <= 0 || view.room <= 0) return seen;
  const kept = Math.max(0, seen.upTo - Math.max(0, seen.height - view.height));
  const bottom = view.height - view.below;
  const touches = bottom - view.room <= Math.max(kept, EDGE);
  return {
    height: view.height,
    upTo: touches ? Math.max(kept, Math.min(bottom, view.height)) : kept,
  };
}

export const isRead = (seen: Seen) => seen.height > 0 && seen.upTo >= seen.height - EDGE;

export const isTooFast = (points: number, ms: number, room: number) =>
  Math.abs(points) * 1_000 > FASTEST * room * ms;

/** How far to scroll to go on reading: to the first place not seen yet, up or down. */
export function readOnBy(seen: Seen, view: ReadingView): number {
  const { upTo } = seeMore(seen, view);
  const top = view.height - view.below - view.room;
  // A few lines already seen stay in sight, to find one's place.
  return Math.min(view.below, Math.max(0, upTo - view.room * 0.25) - top);
}
