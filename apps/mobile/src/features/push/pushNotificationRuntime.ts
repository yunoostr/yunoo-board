import { Option } from "effect";
import { Atom } from "effect/reactivity";
import * as Notifications from "expo-notifications";

import { rootNavigationRef } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  decodeNotificationTarget,
  firstTimeSeen,
  FOREGROUND_BEHAVIOR,
  type NotificationTarget,
} from "./notificationOpening";

export interface PendingNotification {
  readonly target: NotificationTarget;
  /** The tap reached the app before its navigation was ready: it launched the app. */
  readonly launchedApp: boolean;
}

/** The item a tap on a notification asked for, until `PushNotificationOpener` has opened it. */
export const pendingNotificationAtom = Atom.make<PendingNotification | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:push:pending-notification"),
);

/** Opens what a tapped notification points at, also when the tap launched the app. */
export function installPushNotifications(): () => void {
  Notifications.setNotificationHandler({
    handleNotification: async () => FOREGROUND_BEHAVIOR,
  });
  const firstTime = firstTimeSeen();
  const open = (response: Notifications.NotificationResponse | null) => {
    if (response === null || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER)
      return;
    if (!firstTime(response.notification.request.identifier)) return;
    const target = decodeNotificationTarget(response.notification.request.content.data);
    if (Option.isSome(target)) {
      appAtomRegistry.set(pendingNotificationAtom, {
        target: target.value,
        launchedApp: !rootNavigationRef.isReady(),
      });
    }
  };
  void Notifications.getLastNotificationResponseAsync()
    .then(open)
    .catch(() => undefined);
  const subscription = Notifications.addNotificationResponseReceivedListener(open);
  return () => {
    subscription.remove();
    Notifications.setNotificationHandler(null);
  };
}
