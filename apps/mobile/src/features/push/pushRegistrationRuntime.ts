import { resolveLocaleSelection } from "@yunoo/client-runtime/locales";
import { runAtomCommand, serverFeatureStatus } from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentId, PushLocale } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { getNativeLocales } from "gt-react-native";
import { AppState, Platform } from "react-native";

import { DEFAULT_LOCALE, savedLanguage, SUPPORTED_LOCALES } from "../../i18n/locales";
import { createDebugLogger } from "../../lib/debugLog";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { pushEnvironment } from "../../state/push";
import { ensureDecisionsChannel, pushPermissionAtom } from "./pushPermission";
import {
  createPushRegistration,
  DEFAULT_PUSH_KINDS,
  onlyTokenChanges,
  type PushRegistrationTarget,
} from "./pushRegistration";

const pushDebug = createDebugLogger("push");

/** How long removing an environment waits for it to forget this phone. */
const UNREGISTER_TIMEOUT_MS = 2_000;

function easProjectId(): string | null {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return typeof projectId === "string" && projectId !== "" ? projectId : null;
}

async function getExpoPushToken(): Promise<string | null> {
  const projectId = easProjectId();
  if (projectId === null) {
    pushDebug.log("no EAS project id in this build, push registration skipped");
    return null;
  }
  try {
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (error) {
    pushDebug.log("could not get an Expo push token", { error: String(error) });
    return null;
  }
}

/** Notifications are written in French for a French app and in English otherwise. */
function pushLocale(language: string | undefined): PushLocale {
  const { catalogLocale } = resolveLocaleSelection(
    savedLanguage(language),
    getNativeLocales(),
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
  );
  return catalogLocale.startsWith("fr") ? "fr" : "en";
}

const targetAtom = Atom.make((get): PushRegistrationTarget => {
  const preferences = get(mobilePreferencesAtom);
  const settings = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  return {
    granted: get(pushPermissionAtom) === "granted",
    environmentIds: get(connectedEnvironmentIdsAtom),
    locale: pushLocale(settings?.language),
    kinds: settings?.pushKinds ?? DEFAULT_PUSH_KINDS,
  };
}).pipe(
  Atom.withEquality<PushRegistrationTarget>(
    (a, b) =>
      a.granted === b.granted &&
      a.locale === b.locale &&
      a.kinds.length === b.kinds.length &&
      a.kinds.every((kind, index) => kind === b.kinds[index]) &&
      a.environmentIds.length === b.environmentIds.length &&
      a.environmentIds.every((id, index) => id === b.environmentIds[index]),
  ),
  Atom.withLabel("mobile:push:registration-target"),
);

const registration = createPushRegistration({
  platform: Platform.OS === "ios" ? "ios" : "android",
  getToken: getExpoPushToken,
  onTokenChange: (listener) => {
    const changed = onlyTokenChanges(listener);
    const subscription = Notifications.addPushTokenListener((token) => changed(token.data));
    return () => subscription.remove();
  },
  register: async (environmentId, input) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      pushEnvironment.register,
      { environmentId, input },
      // A server that predates the method answers with a defect the app has no use to shout about.
      { reportFailure: false, reportDefect: false },
    );
    const outcome =
      result._tag === "Success"
        ? "registered"
        : serverFeatureStatus(result) === "unsupported"
          ? "unsupported"
          : "failed";
    pushDebug.log("push.register", { environmentId, outcome });
    return outcome;
  },
  unregister: async (environmentId, token) => {
    await runAtomCommand(
      appAtomRegistry,
      pushEnvironment.unregister,
      { environmentId, input: { token } },
      { reportFailure: false, reportDefect: false },
    );
  },
});

/** Registers this phone with each environment once the system lets the app notify. */
export function installPushRegistration(): () => void {
  void ensureDecisionsChannel().catch(() => undefined);
  const unsubscribe = appAtomRegistry.subscribe(
    targetAtom,
    (target) => void registration.update(target),
    { immediate: true },
  );
  // A machine that stayed connected while the app was away announces nothing, so a failed
  // registration is tried again on return.
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") void registration.update(appAtomRegistry.get(targetAtom));
  });
  return () => {
    unsubscribe();
    appState.remove();
    registration.dispose();
  };
}

/**
 * Registers now with the current target and says whether every environment holds it. A build
 * that cannot register at all (no EAS project) has nothing to confirm.
 */
export async function confirmPushRegistration(): Promise<boolean> {
  if (easProjectId() === null) return true;
  await registration.update(appAtomRegistry.get(targetAtom));
  return registration.isRegistered();
}

/** Asks the environment to forget this phone before it is removed or switched off, giving up after a moment: it may not answer. */
export async function unregisterPush(environmentId: EnvironmentId): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, UNREGISTER_TIMEOUT_MS);
  });
  await Promise.race([registration.unregister(environmentId).catch(() => undefined), timeout]);
  clearTimeout(timer);
}
