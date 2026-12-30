import { useEffect, useEffectEvent } from "react";

import { useSidebar } from "../../ui/sidebar";

/** Set while the review folded the bar itself, so a reload still knows to open it again. */
const FOLDED_KEY = "yunoo:review-folded-bar";

/**
 * Folds the bar while a review sits beside the conversation, and gives it back after. A bar the
 * person had folded stays folded, and one they open again during the review stays open.
 */
export function useFoldedBar(active: boolean) {
  const { open, setOpen, isMobile } = useSidebar();
  const fold = useEffectEvent(() => {
    if (isMobile || !open) return;
    sessionStorage.setItem(FOLDED_KEY, "1");
    setOpen(false);
  });
  const giveBack = useEffectEvent(() => {
    if (sessionStorage.getItem(FOLDED_KEY) === null) return;
    sessionStorage.removeItem(FOLDED_KEY);
    setOpen(true);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the bar belongs to the frame, above the panel that folds it
  useEffect(() => {
    if (!active) return;
    fold();
    return () => giveBack();
  }, [active]);
}
