import type { EnvironmentId } from "@yunoo/contracts";

import type { StateStorage } from "./lib/storage";

/**
 * Names the app's own server while this browser is signed out of it. It is in localStorage so that
 * every open tab stops keeping the account's data at once, even for an answer still on its way.
 */
export const SIGNED_OUT_STORAGE_KEY = "yunoo:signed-out";

/** The marker's value while the app does not know its server's id yet. */
export const SIGNED_OUT_OF_UNKNOWN_SERVER = "unknown";

export function readSignedOutEnvironmentId(): string | null {
  try {
    return window.localStorage.getItem(SIGNED_OUT_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeSignedOutEnvironmentId(
  environmentId: EnvironmentId | typeof SIGNED_OUT_OF_UNKNOWN_SERVER | null,
): void {
  try {
    if (environmentId === null) window.localStorage.removeItem(SIGNED_OUT_STORAGE_KEY);
    else window.localStorage.setItem(SIGNED_OUT_STORAGE_KEY, environmentId);
  } catch {}
}

/** Storage for what names threads, files, pages or searches: it takes nothing while signed out. */
export function accountStorage(storage: StateStorage): StateStorage {
  return {
    getItem: (name) => storage.getItem(name),
    setItem: (name, value) => {
      if (readSignedOutEnvironmentId() === null) return storage.setItem(name, value);
    },
    removeItem: (name) => storage.removeItem(name),
  };
}
