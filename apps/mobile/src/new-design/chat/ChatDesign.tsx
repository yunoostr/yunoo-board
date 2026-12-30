import { useMemo, type ReactNode } from "react";

import {
  AppearanceThemeVariables,
  useAppearancePreferences,
} from "../../features/settings/appearance/AppearancePreferencesProvider";
import { getNewDesignColors } from "../colors";
import { useNewFrame } from "../frame/new-frame-context";
import { ChatDesignContext } from "./chatContext";
import { chatThemeVariables } from "./chatTheme";

/** Decides once for a whole conversation, which is in one design or in the other: tablets keep the current one. */
export function ChatDesign(props: { readonly children: ReactNode }) {
  return useNewFrame() ? <NewChatDesign>{props.children}</NewChatDesign> : props.children;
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
