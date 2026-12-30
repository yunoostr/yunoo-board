import { useMemo, type ReactNode } from "react";

import {
  AppearanceThemeVariables,
  useAppearancePreferences,
} from "../../features/settings/appearance/AppearancePreferencesProvider";
import { getNewDesignColors } from "../colors";
import { useNewDesignEnabled } from "../useNewDesignEnabled";
import { ChatDesignContext } from "./chatContext";
import { chatThemeVariables } from "./chatTheme";

/** Reads the setting once for a whole conversation, which is in one design or in the other. */
export function ChatDesign(props: { readonly children: ReactNode }) {
  return useNewDesignEnabled() ? <NewChatDesign>{props.children}</NewChatDesign> : props.children;
}

function NewChatDesign(props: { readonly children: ReactNode }) {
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
    <AppearanceThemeVariables variables={variables}>
      <ChatDesignContext value={colors}>{props.children}</ChatDesignContext>
    </AppearanceThemeVariables>
  );
}
