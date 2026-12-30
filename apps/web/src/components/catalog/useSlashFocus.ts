import { useEffect, useRef } from "react";

import { isEditableFocused } from "~/lib/editableFocus";

/** The search field "/" focuses from anywhere on the page. */
export function useSlashFocus() {
  const input = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- listens on the page's window for "/" while the catalog is mounted
  useEffect(() => {
    const view = input.current?.ownerDocument.defaultView;
    if (!view) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.defaultPrevented) return;
      // On keyboards where "/" needs AltGr, Windows reports Ctrl and Alt with it.
      const altGraph = event.getModifierState("AltGraph") || (event.ctrlKey && event.altKey);
      if ((event.ctrlKey || event.altKey) && !altGraph) return;
      // Typing, or a popup with the focus such as the filter, keeps its "/".
      if (isEditableFocused(event.target)) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"], [role="menu"]') !== null
      )
        return;
      event.preventDefault();
      input.current?.focus();
    };
    view.addEventListener("keydown", onKeyDown);
    return () => view.removeEventListener("keydown", onKeyDown);
  }, []);
  return input;
}
