import { flushSync } from "react-dom";

import { observeResize } from "~/lib/observeResize";

/** A badge's name as drawn, with what holds its message's height when the name came late. */
export interface DrawnName {
  readonly name: string;
  /** The most the name may take, in pixels; null leaves it its own width. */
  readonly nameWidth: number | null;
  /** Room left beside the badge, outside its frame, in pixels. */
  readonly gap: number;
  /** The width of the message the two above were measured in; null when they hold nothing. */
  readonly column: number | null;
}

/** A name at its own width, with nothing held. */
export const freeName = (name: string): DrawnName => ({
  name,
  nameWidth: null,
  gap: 0,
  column: null,
});

export interface LateName {
  /** The element of the name; the badge is its parent. */
  readonly label: HTMLElement;
  readonly name: string;
  readonly draw: (drawn: DrawnName) => void;
}

const BLOCKS = "p, li, table, h1, h2, h3, h4, h5, h6, .chat-markdown";
/** How finely the room between the old name and the new one is shared out: to an eighth. */
const STEPS = [0.5, 0.25, 0.125];

const waiting = new Set<LateName>();

/**
 * Draws a name that came after its badge was on screen, before the next paint and together with
 * the others that came with it. The frame fits the new name. When that would add a line to the
 * paragraph or take one away, the name gets only as much room as keeps the height. Returns what
 * cancels it.
 */
export function drawLateName(late: LateName): () => void {
  if (waiting.size === 0) queueMicrotask(drawWaiting);
  waiting.add(late);
  return () => void waiting.delete(late);
}

const columnOf = (label: HTMLElement) =>
  label.closest(".chat-markdown") ?? label.closest(BLOCKS) ?? label;

/**
 * Gives a name its own width back once its message is no longer as wide as when the height was
 * held: its lines break elsewhere, so what was held no longer keeps anything. Returns what stops it.
 */
export function freeNameOnResize(label: HTMLElement, column: number, free: () => void): () => void {
  const element = columnOf(label);
  return observeResize([element], () => {
    const width = widthOf(element);
    // A message out of view has no width.
    if (width > 0 && Math.abs(width - column) > 0.5) free();
  });
}

const widthOf = (element: Element) => element.getBoundingClientRect().width;
const heightOf = (element: Element) => element.getBoundingClientRect().height;

function drawWaiting() {
  const names = [...waiting].map((late) => ({
    late,
    block: late.label.closest(BLOCKS) ?? late.label,
    before: widthOf(late.label),
  }));
  waiting.clear();
  const heights = new Map(names.map(({ block }) => [block, heightOf(block)]));
  flushSync(() => {
    for (const { late } of names) late.draw(freeName(late.name));
  });

  // The share of the change each paragraph takes without changing height; none always fits.
  const shares = new Map<Element, number>();
  for (const [block, height] of heights) if (heightOf(block) !== height) shares.set(block, 0);
  if (shares.size === 0) return;
  const held = names.flatMap((name) =>
    shares.has(name.block) ? [{ ...name, own: widthOf(name.late.label) }] : [],
  );
  const draw = (step: number) =>
    flushSync(() => {
      for (const { late, block, before, own } of held) {
        const width = before + (own - before) * (shares.get(block)! + step);
        late.draw(
          width === own
            ? freeName(late.name)
            : {
                name: late.name,
                nameWidth: width < own ? width : null,
                gap: Math.max(0, width - own),
                column: widthOf(columnOf(late.label)),
              },
        );
      }
    });
  for (const step of STEPS) {
    draw(step);
    for (const [block, share] of shares) {
      if (heightOf(block) === heights.get(block)) shares.set(block, share + step);
    }
  }
  draw(0);
}
