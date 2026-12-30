/** Where the text of a request stands in the conversation, in points. */
export interface ReadingView {
  /** How tall the text is. 0 until it is laid out. */
  readonly height: number;
  /** The room between the header and the answers. */
  readonly room: number;
  /** What is left to scroll before the end of the conversation, where the text ends. */
  readonly below: number;
}

/** What the person has had on screen: nothing yet, its beginning, or all of it down to its end. */
export type Reading = "unread" | "started" | "read";

/** The end is on screen when no more than this is left under it: its own bottom padding. */
const END_SLACK = 8;

/**
 * How far a request has been read. Its end counts only once its beginning was on screen: a long
 * text that opens on its last line was not read. Read stays read, whatever moves afterwards.
 */
export function nextReading(reading: Reading, view: ReadingView): Reading {
  if (reading === "read" || view.height <= 0 || view.room <= 0) return reading;
  const startSeen = view.height <= view.room + view.below + END_SLACK;
  const endSeen = view.below <= END_SLACK;
  if (startSeen && endSeen) return "read";
  if (reading === "started" && endSeen) return "read";
  return startSeen && view.below < view.height ? "started" : reading;
}

/** How far to scroll to go on reading: up to the beginning when it was not seen, else a page down. */
export function readOnBy(reading: Reading, view: ReadingView): number {
  if (reading === "unread") return view.below - Math.max(0, view.height - view.room);
  return Math.min(view.below, Math.max(view.room * 0.75, 1));
}
