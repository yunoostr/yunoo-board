import { useMemo, type ReactNode } from "react";

import {
  AppearanceThemeVariables,
  useAppearancePreferences,
} from "../../features/settings/appearance/AppearancePreferencesProvider";
import { getNewDesignColors } from "../colors";
import { useNewFrame } from "../frame/new-frame-context";
import { useNewDesignEnabled } from "../useNewDesignEnabled";
import { ChatDesignContext } from "./chatContext";
import { chatThemeVariables } from "./chatTheme";

/**
 * Reads the setting once for a whole conversation, which is in one design or in the other. A window
 * with columns, such as a tablet's, keeps the current one; the tree is the same in both, so
 * unfolding a phone does not start the open conversation over.
 */
export function ChatDesign(props: { readonly children: ReactNode }) {
  return useNewDesignEnabled() ? <NewChatDesign>{props.children}</NewChatDesign> : props.children;
}

function NewChatDesign(props: { readonly children: ReactNode }) {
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
