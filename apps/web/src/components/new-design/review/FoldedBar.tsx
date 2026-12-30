import { useEffect, useEffectEvent } from "react";

import { useSidebar } from "../../ui/sidebar";

/** Set while a review folded the bar itself, so a reload still knows to open it again. */
const FOLDED_KEY = "yunoo:review-folded-bar";

/** Going from one pull request to another replaces the review: the next one counts itself first. */
let openReviews = 0;

/**
 * Folds the bar while a review sits beside the conversation, and gives it back once none does. A
 * bar the person had folded stays folded, and one they open again during the review stays open.
 */
export function FoldedBar() {
  const { open, setOpen, isMobile } = useSidebar();
  const fold = useEffectEvent(() => {
    if (!open || isMobile || sessionStorage.getItem(FOLDED_KEY) !== null) return;
    sessionStorage.setItem(FOLDED_KEY, "1");
    setOpen(false);
  });
  const giveBack = useEffectEvent(() => {
    if (openReviews > 0 || sessionStorage.getItem(FOLDED_KEY) === null) return;
    sessionStorage.removeItem(FOLDED_KEY);
    setOpen(true);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the bar belongs to the frame, above the panel that folds it
  useEffect(() => {
    openReviews += 1;
    fold();
    return () => {
      openReviews -= 1;
      queueMicrotask(() => giveBack());
    };
  }, []);
  return null;
}
