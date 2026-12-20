import * as Notifications from "expo-notifications";
import { msg } from "gt-react-native";
import { Platform } from "react-native";
import { Atom } from "effect/reactivity";

import { m } from "../../i18n/messages";
import { makePermissionStatusAtom } from "../../lib/permissionStatusAtom";
import { appAtomRegistry } from "../../state/atom-registry";

/** "undetermined" until the system has been asked; the row in the Inbox shows only then. */
export type PushPermission = "checking" | "undetermined" | "granted" | "denied";

export const DECISIONS_CHANNEL_ID = "decisions";

function permissionFrom(status: Notifications.NotificationPermissionsStatus): PushPermission {
  if (status.granted) return "granted";
  return status.status === Notifications.PermissionStatus.UNDETERMINED ? "undetermined" : "denied";
}

export const pushPermissionAtom = makePermissionStatusAtom<PushPermission>({
  label: "mobile:push:permission",
  initial: "checking",
  read: () =>
    Notifications.getPermissionsAsync().then(permissionFrom, () => "denied" as PushPermission),
}).pipe(Atom.keepAlive);

/** Android shows the permission request only for an app that has a channel. */
export async function ensureDecisionsChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(DECISIONS_CHANNEL_ID, {
    name: m(msg("Decisions to make")),
    importance: Notifications.AndroidImportance.HIGH,
  });
}

/** Opens the system's request, the only place the app ever asks. */
export async function requestPushPermission(): Promise<void> {
  await ensureDecisionsChannel().catch(() => undefined);
  const status = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  }).then(permissionFrom, () => "denied" as PushPermission);
  appAtomRegistry.set(pushPermissionAtom, status);
}
