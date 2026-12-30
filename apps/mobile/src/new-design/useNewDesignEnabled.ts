import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";

import { mobilePreferencesAtom } from "../state/preferences";

/** On unless the user turned it off in Settings, Labs. */
export const newDesignEnabledAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return !AsyncResult.isSuccess(preferences) || preferences.value.newDesignEnabled !== false;
}).pipe(Atom.withLabel("mobile:new-design-enabled"));

/**
 * The setting itself. A window with columns, such as a tablet's, keeps the current design whatever it
 * says: screens ask `useNewFrame()`.
 */
export function useNewDesignEnabled(): boolean {
  return useAtomValue(newDesignEnabledAtom);
}
