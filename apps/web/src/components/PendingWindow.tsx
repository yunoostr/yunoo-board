import { msg } from "gt-react";
import { useEffect, useEffectEvent, useLayoutEffect } from "react";
import { createPortal } from "react-dom";

import { m } from "../i18n/messages";
import { chunkLoadState } from "../lib/chunkReloadGuard";
import { holdKeys } from "../lib/keyHold";
import { toastManager } from "./ui/toast";

/**
 * Stands in, unseen, for a window that was asked for while its code is on its way. As behind the
 * window itself, nothing reaches the page: a click or Escape cancels the request, other keys are
 * held back. Focus stays where it was. A failed load cancels too, with a message.
 */
export function PendingWindow({
  load,
  onCancel,
  onKey,
}: {
  readonly load: () => Promise<unknown>;
  readonly onCancel: () => void;
  readonly onKey?: (event: KeyboardEvent) => void;
}) {
  const cancel = useEffectEvent(onCancel);
  const handleKey = useEffectEvent((event: KeyboardEvent) => onKey?.(event));
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds the page's keys back from the commit that asks for the window until the one that shows it
  useLayoutEffect(
    () => holdKeys({ onEscape: () => cancel(), onKey: (event) => handleKey(event) }),
    [],
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- fetches the window's code while it is waited for
  useEffect(() => {
    let waiting = true;
    load().catch(() => {
      if (!waiting) return;
      cancel();
      if (chunkLoadState.reloadScheduled) return;
      toastManager.add({
        type: "error",
        title: m(msg("This window could not load. Reload the app and try again.")),
      });
    });
    return () => {
      waiting = false;
    };
  }, [load]);
  return createPortal(
    <div
      aria-hidden
      className="fixed inset-0 z-[60] [-webkit-app-region:no-drag]"
      data-pending-window=""
      // A press would take focus from the page before the click cancels.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onCancel}
    />,
    document.body,
  );
}
