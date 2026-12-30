/** Where a frame that lays out what it holds has put it, line by line, and the room it leaves. */
import { isInDesignFlow } from "@yunoo/shared/designArrows";
import { autoLayoutOf } from "@yunoo/shared/designLayout";

import { PAGE_SPACE, placeIn, uprightAround } from "../designGeometry";
import type { DesignNode } from "../designTree";
import type { DesignRect } from "../designView";

/** In units of the page, less than this is what rounding leaves. */
const ROUNDING = 0.01;

export interface LaidOut {
  readonly id: string;
  /** Around all of it, in the frame that holds it. */
  readonly rect: DesignRect;
}

export const rectInFrame = (node: DesignNode): DesignRect =>
  uprightAround(placeIn(PAGE_SPACE, node.outline));

/** What takes a place in a frame, in the order it is laid out. */
export const laidOutIn = (frame: DesignNode): ReadonlyArray<LaidOut> =>
  frame.children
    .filter(({ element }) => isInDesignFlow(element))
    .map((node) => ({ id: node.element.id, rect: rectInFrame(node) }));

/** The lines of a frame that goes on several: one that starts back to the left starts another. */
export function linesOf(shown: ReadonlyArray<LaidOut>): ReadonlyArray<ReadonlyArray<LaidOut>> {
  const lines: Array<Array<LaidOut>> = [];
  for (const each of shown) {
    const last = lines.at(-1)?.at(-1);
    const isBack = last !== undefined && each.rect.x < last.rect.x + last.rect.width - ROUNDING;
    if (last === undefined || isBack) lines.push([each]);
    else lines.at(-1)!.push(each);
  }
  return lines;
}

export const lineEdges = (line: ReadonlyArray<LaidOut>) => ({
  top: Math.min(...line.map(({ rect }) => rect.y)),
  bottom: Math.max(...line.map(({ rect }) => rect.y + rect.height)),
});

/** The room between two elements or two lines, and the way it is measured. */
export interface LayoutGap {
  readonly along: "x" | "y";
  readonly rect: DesignRect;
}

/** The room a frame leaves between what it holds, in the frame. */
export function layoutGaps(frame: DesignNode): ReadonlyArray<LayoutGap> {
  const layout = autoLayoutOf(frame.element);
  if (layout === null) return [];
  const { padding } = layout;
  const inside = {
    x: padding.left,
    y: padding.top,
    width: frame.box.width - padding.left - padding.right,
    height: frame.box.height - padding.top - padding.bottom,
  };
  const between = (
    line: ReadonlyArray<LaidOut>,
    { y, height }: { readonly y: number; readonly height: number },
  ) =>
    line.slice(1).map(({ rect }, index): LayoutGap => {
      const before = line[index]!.rect;
      const x = before.x + before.width;
      return { along: "x", rect: { x, y, width: rect.x - x, height } };
    });
  const below = (tops: ReadonlyArray<{ readonly top: number; readonly bottom: number }>) =>
    tops.slice(1).map(({ top }, index): LayoutGap => {
      const y = tops[index]!.bottom;
      return { along: "y", rect: { x: inside.x, y, width: inside.width, height: top - y } };
    });
  const shown = laidOutIn(frame);
  const lines = layout.wrap ? linesOf(shown) : [shown];
  const gaps =
    layout.direction === "column"
      ? below(shown.map((each) => lineEdges([each])))
      : layout.wrap
        ? [
            ...lines.flatMap((line) => {
              const { top, bottom } = lineEdges(line);
              return between(line, { y: top, height: bottom - top });
            }),
            ...below(lines.map(lineEdges)),
          ]
        : between(shown, inside);
  // What is over the next one leaves none.
  return gaps.filter(({ rect }) => rect.width > ROUNDING && rect.height > ROUNDING);
}
