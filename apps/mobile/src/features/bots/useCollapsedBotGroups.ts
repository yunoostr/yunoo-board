import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

/** The groups of the Bots tab the user folded, kept between launches. */
export function useCollapsedBotGroups() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferences);
  const saved = loaded ? preferences.value.botGroupsCollapsed : undefined;
  const collapsed = useMemo(() => new Set(saved ?? []), [saved]);
  const toggle = (key: string) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => {
        const next = new Set(current.botGroupsCollapsed ?? []);
        if (!next.delete(key)) next.add(key);
        return { botGroupsCollapsed: [...next] };
      },
    });
  };
  return { collapsed, toggle } as const;
}
