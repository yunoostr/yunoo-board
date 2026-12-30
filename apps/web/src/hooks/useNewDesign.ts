import { useSyncExternalStore } from "react";

import {
  getClientSettings,
  getClientSettingsHydratedSnapshot,
  subscribeClientSettingsHydration,
} from "./useSettings";

let loadedValue: boolean | null = null;

/**
 * Whether this page uses the new design. The saved setting is read once per load, as soon as the
 * settings are ready: switching the frame live would remount the open thread and drop what is
 * being written in it. Read `newDesignEnabled` itself only to show or change the setting.
 */
export function isNewDesign(): boolean {
  if (loadedValue === null && getClientSettingsHydratedSnapshot()) {
    loadedValue = getClientSettings().newDesignEnabled;
  }
  return loadedValue ?? false;
}

export function useNewDesign(): boolean {
  return useSyncExternalStore(subscribeClientSettingsHydration, isNewDesign, isNewDesign);
}
