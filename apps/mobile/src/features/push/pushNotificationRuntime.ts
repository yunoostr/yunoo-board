import { Option } from "effect";
import { Atom } from "effect/reactivity";
import * as Notifications from "expo-notifications";

import { appAtomRegistry } from "../../state/atom-registry";
import {
  decodeNotificationTarget,
  firstTimeSeen,
  foregroundBehavior,
  type NotificationTarget,
} from "./notificationOpening";

/** The item a tap on a notification asked for, until `PushNotificationOpener` has opened it. */
export const pendingNotificationTargetAtom = Atom.make<NotificationTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:push:pending-notification-target"),
);

/** Opens what a tapped notification points at, also when the tap launched the app. */
export function installPushNotifications(): () => void {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) =>
      foregroundBehavior(
        Option.getOrNull(decodeNotificationTarget(notification.request.content.data)),
      ),
  });
  const firstTime = firstTimeSeen();
  const open = (response: Notifications.NotificationResponse | null) => {
    if (response === null || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER)
      return;
    if (!firstTime(response.notification.request.identifier)) return;
    const target = decodeNotificationTarget(response.notification.request.content.data);
    if (Option.isSome(target)) appAtomRegistry.set(pendingNotificationTargetAtom, target.value);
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
