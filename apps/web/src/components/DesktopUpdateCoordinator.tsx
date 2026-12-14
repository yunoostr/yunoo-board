import { useEffect } from "react";

import { applyDesktopUpdateState } from "../desktopUpdate";
import { useDesktopUpdateState } from "../state/desktopUpdates";

export function DesktopUpdateCoordinator() {
  const state = useDesktopUpdateState();
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- raises the notice toast, which lives outside React
  useEffect(() => {
    if (state !== undefined) applyDesktopUpdateState(state);
  }, [state]);
  return null;
}
