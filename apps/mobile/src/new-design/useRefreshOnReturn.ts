import { useEffect, useEffectEvent } from "react";
import { AppState } from "react-native";

/** Calls `refresh` when the person comes back to the app, as after a sign-in in their browser. */
export function useRefreshOnReturn(refresh: () => void) {
  const onReturn = useEffectEvent(refresh);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the app coming to the front is an event of the system
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") onReturn();
    });
    return () => subscription.remove();
  }, []);
}
