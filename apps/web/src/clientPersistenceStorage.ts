import { BrowserLinkTarget, ClientSettingsSchema, type ClientSettings } from "@yunoo/contracts";

import { getLocalStorageItem, setLocalStorageItem } from "./hooks/useLocalStorage";

const CLIENT_SETTINGS_STORAGE_KEY = "yunoo:client-settings:v1";
const LINK_TARGET_STORAGE_KEY = "yunoo:browser-link-target:v1";

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

export function readBrowserClientSettings(): ClientSettings | null {
  if (!hasWindow()) {
    return null;
  }

  return getLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, ClientSettingsSchema);
}

export function writeBrowserClientSettings(settings: ClientSettings): void {
  if (!hasWindow()) {
    return;
  }

  setLocalStorageItem(CLIENT_SETTINGS_STORAGE_KEY, settings, ClientSettingsSchema);
}

/**
 * This version's last saved link target, kept apart from the settings: an older version rewrites
 * those whole, without the mark that tells a choice from its old default.
 */
export function readSavedLinkTarget(): BrowserLinkTarget | null {
  try {
    return getLocalStorageItem(LINK_TARGET_STORAGE_KEY, BrowserLinkTarget);
  } catch {
    return null;
  }
}

export function writeSavedLinkTarget(target: BrowserLinkTarget): void {
  try {
    setLocalStorageItem(LINK_TARGET_STORAGE_KEY, target, BrowserLinkTarget);
  } catch {
    // The settings hold the choice; this copy only guards it against an older version.
  }
}

/** Storage events fire only for other tabs' writes; a null key means storage was cleared. */
export function subscribeBrowserClientSettingsWrites(onChange: () => void): () => void {
  if (!hasWindow()) {
    return () => undefined;
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === CLIENT_SETTINGS_STORAGE_KEY || event.key === null) {
      onChange();
    }
  };
  const target = window;
  target.addEventListener("storage", handleStorage);
  return () => target.removeEventListener("storage", handleStorage);
}
