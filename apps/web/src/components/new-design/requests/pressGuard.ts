import { useEffect, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { OWNS_KEYS } from "../../inbox/useInboxShortcut";

/** A request answers nothing for this long after it opens or changes: the press was meant for what was there. */
const GUARD_MS = 500;

/**
 * Lets a press through only when it was meant for what is on screen: not the second click of a
 * double click, and not one that lands as the request opens or as what it shows changes. Mount it
 * anew with each request, and give it `shown`, all that the answer is about, when that can change.
 */
export function usePressGuard(shown = "") {
  const [opened, setOpened] = useState(() => ({ shown, at: performance.now() }));
  if (opened.shown !== shown) setOpened(() => ({ shown, at: performance.now() }));
  return (event?: { readonly detail: number }) =>
    (event === undefined || event.detail <= 1) && performance.now() - opened.at >= GUARD_MS;
}

/** The keys 1 to 9 pick a choice, unless a field, a dialog or a menu has the focus. */
export function useDigitShortcuts(count: number, pick: (index: number) => void) {
  const run = useStableCallback((key: string) => {
    const index = Number(key) - 1;
    if (!/^[1-9]$/.test(key) || index >= count) return false;
    pick(index);
    return true;
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds a window keydown listener while the choices are on screen
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest(OWNS_KEYS) !== null) return;
      if (run(event.key)) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [run]);
}
