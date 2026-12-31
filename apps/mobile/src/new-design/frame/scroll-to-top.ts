import { use, useEffect, useEffectEvent } from "react";

import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useNewFrame } from "./new-frame-context";

const listeners = new Set<() => void>();

/** Pressing the icon of the list on screen takes it back to its top. */
export function scrollFrameListToTop() {
  for (const listener of listeners) listener();
}

export function useFrameScrollToTop(scroll: () => void) {
  const newFrame = useNewFrame();
  const shown = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const handle = useEffectEvent(scroll);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- subscribes the list on screen to the bottom icons, which are outside it
  useEffect(() => {
    if (!newFrame || !shown) return;
    const listener = () => handle();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [newFrame, shown]);
}
