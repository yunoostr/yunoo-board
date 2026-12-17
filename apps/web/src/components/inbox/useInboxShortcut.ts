import { useEffect } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

/** Elements that take a bare key for themselves. */
export const OWNS_KEYS =
  "input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]";

/** Runs `handler` on a bare letter key, unless a field, dialog or menu has the focus. */
export function useInboxShortcut(key: string, handler: () => void) {
  const run = useStableCallback(handler);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds a window keydown listener while the page is mounted
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== key) return;
      if (event.target instanceof Element && event.target.closest(OWNS_KEYS) !== null) return;
      event.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [key, run]);
}
