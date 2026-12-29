import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import { useAtomCommand } from "./use-atom-command";

/** What the user folded in a list, kept between launches under that preference. */
export function useCollapsedKeys(preference: "botGroupsCollapsed" | "automationSectionsCollapsed") {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferences);
  const saved = loaded ? preferences.value[preference] : undefined;
  const collapsed = useMemo(() => new Set(saved ?? []), [saved]);
  const toggle = (key: string) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => {
        const next = new Set(current[preference] ?? []);
        if (!next.delete(key)) next.add(key);
        return { [preference]: [...next] };
      },
    });
  };
  return { collapsed, toggle } as const;
}
