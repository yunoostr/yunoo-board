import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { msg } from "gt-react-native";
import { Platform } from "react-native";
import { Atom } from "effect/reactivity";

import { m } from "../../i18n/messages";
import { makePermissionStatusAtom } from "../../lib/permissionStatusAtom";
import { whenProtectedDataAvailable } from "../../lib/protectedData";
import { appAtomRegistry } from "../../state/atom-registry";

/** "undetermined" until the system has been asked; the row in the Inbox shows only then. */
export type PushPermission = "checking" | "undetermined" | "granted" | "denied";

export const DECISIONS_CHANNEL_ID = "decisions";

const askedStorageKey = "yunoo.push-permission-asked.v1";

async function wasAsked(): Promise<boolean> {
  try {
    await whenProtectedDataAvailable();
    return (await SecureStore.getItemAsync(askedStorageKey)) !== null;
  } catch {
    return false;
  }
}

async function readPermission(): Promise<PushPermission> {
  const status = await Notifications.getPermissionsAsync().catch(() => null);
  if (status === null) return "denied";
  if (status.granted) return "granted";
  if (status.status === Notifications.PermissionStatus.UNDETERMINED) return "undetermined";
  // Android reports a permission never asked for as denied, but one it can still ask for.
  return Platform.OS === "android" && status.canAskAgain && !(await wasAsked())
    ? "undetermined"
    : "denied";
}

export const pushPermissionAtom = makePermissionStatusAtom<PushPermission>({
  label: "mobile:push:permission",
  initial: "checking",
  read: readPermission,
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
  await SecureStore.setItemAsync(askedStorageKey, "1").catch(() => undefined);
  await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  }).catch(() => undefined);
  appAtomRegistry.set(pushPermissionAtom, await readPermission());
}
