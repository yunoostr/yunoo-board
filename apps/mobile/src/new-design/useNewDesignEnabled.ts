import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";

import { mobilePreferencesAtom } from "../state/preferences";

/** Off until the user turns it on in Settings, Labs, and while the preferences load. */
export const newDesignEnabledAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences) && preferences.value.newDesignEnabled === true;
}).pipe(Atom.withLabel("mobile:new-design-enabled"));

/** Read it as high in the tree as possible: a screen is the current one or the new one, not a mix. */
export function useNewDesignEnabled(): boolean {
  return useAtomValue(newDesignEnabledAtom);
}
