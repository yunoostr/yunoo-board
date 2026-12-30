import { useMemo, type ReactNode } from "react";

import {
  AppearanceThemeVariables,
  useAppearancePreferences,
} from "../../features/settings/appearance/AppearancePreferencesProvider";
import { getNewDesignColors } from "../colors";
import { useNewFrame } from "../frame/new-frame-context";
import { ChatDesignContext } from "./chatContext";
import { chatThemeVariables } from "./chatTheme";

/**
 * Says once for a whole conversation, its questions and approvals included, which design it is in:
 * the one of the navigation around it. Tablets and unfolded phones keep the current one. The tree
 * is the same in both, so folding a phone does not start the open conversation over.
 */
export function ChatDesign(props: { readonly children: ReactNode }) {
  const active = useNewFrame();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const colors = useMemo(
    () => getNewDesignColors(themeId, themeAppearance, themeVariables),
    [themeId, themeAppearance, themeVariables],
  );
  const variables = useMemo(
    () => chatThemeVariables(themeVariables, colors),
    [themeVariables, colors],
  );
  return (
    <AppearanceThemeVariables variables={active ? variables : themeVariables}>
      <ChatDesignContext value={active ? colors : null}>{props.children}</ChatDesignContext>
    </AppearanceThemeVariables>
  );
}
