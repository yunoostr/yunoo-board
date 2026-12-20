import * as Notifications from "expo-notifications";
import { useEffect } from "react";
import { AppState } from "react-native";

import { useInboxIconBadge } from "../../state/inbox";

/** The icon's badge follows the Inbox tab's, and is set again on each return to the app: a push may have set another. */
export function PushBadgeSync() {
  const count = useInboxIconBadge();
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- mirrors the Inbox tab's count onto the app icon, a native value
  useEffect(() => {
    if (count === null) return;
    const setBadge = () => void Notifications.setBadgeCountAsync(count).catch(() => undefined);
    setBadge();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setBadge();
    });
    return () => subscription.remove();
  }, [count]);
  return null;
}
