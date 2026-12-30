import { createContext, type RefObject, use, useLayoutEffect, useState } from "react";

import { observeResize } from "../../../lib/observeResize";

/**
 * What the row above a review gives up when it is too narrow, in this order: the merge button's
 * long text, then what the "…" menu can hold instead, then the merge button's text.
 */
const GIVEN_UP = ["long", "stack", "opinion", "checks", "text"] as const;

export type ReviewRowPart = (typeof GIVEN_UP)[number];

/** The first `count` parts, as the row's `data-without` says them to the styles. */
const without = (count: number) => GIVEN_UP.slice(0, count).join(" ");

/** The parts the row has no room for. */
export const ReviewRowWithout = createContext<ReadonlyArray<ReviewRowPart>>([]);
export const useReviewRowWithout = () => use(ReviewRowWithout);

/**
 * The row's words are measured as they are: their length changes with the language and the state.
 * `ends` changes when a button comes to an end of the row, or leaves it.
 */
export function useReviewRowFit(rowRef: RefObject<HTMLDivElement | null>, ends: string) {
  const [count, setCount] = useState(0);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reads what fits from the DOM, again when the row or what it holds changes size
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (row === null) return;
    const fit = () => {
      const end =
        row.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(row).paddingRight);
      // The buttons stand last. Half a pixel is what rounding a width takes.
      const isOver = () => (row.lastElementChild?.getBoundingClientRect().right ?? 0) > end + 0.5;
      let next = 0;
      // Shows what a button may say next, so that saying it takes nothing from the row.
      row.dataset.measuring = "";
      row.dataset.without = without(next);
      while (next < GIVEN_UP.length && isOver()) {
        next += 1;
        row.dataset.without = without(next);
      }
      delete row.dataset.measuring;
      setCount(next);
    };
    fit();
    return observeResize([row, ...row.children], fit);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- another button in the row is another child to measure and observe
  }, [rowRef, ends]);
  return { attribute: without(count), parts: GIVEN_UP.slice(0, count) };
}
