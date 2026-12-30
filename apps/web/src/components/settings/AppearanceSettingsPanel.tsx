import { useState } from "react";
import { useGT } from "gt-react";
import { useAppFrame } from "../new-design/appFrameSlots";
import { AppearancePage } from "../new-design/settings/AppearancePage";
import { useCustomThemes } from "../../hooks/useCustomThemes";
import { useTheme } from "../../hooks/useTheme";
import { ThemeLibrary } from "./ThemeSettings";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { AdvancedSettings } from "./AdvancedSettings";
import {
  ChatWidthRow,
  ComposerContextRow,
  ContrastRow,
  EffortDisplayRow,
  EnvironmentIdentificationRow,
  HtmlPreviewWidthRow,
  MathRenderingRow,
  PanelAnimationsRow,
} from "./AppearanceRows";
import { TypographySection } from "./TypographySettings";
import { ThreadDetailsItemsRow } from "./ThreadDetailsItemsRow";
import { SidebarRowLayoutRow } from "./SidebarRowLayoutRow";

export function AppearanceSettingsPanel() {
  return useAppFrame() === null ? <CurrentAppearancePage /> : <AppearancePage />;
}

function CurrentAppearancePage() {
  const searchableSetting = useSearchableSetting();
  const {
    appearanceMode,
    refreshTheme,
    resolvedTheme,
    setAppearanceMode,
    setTheme,
    setThemeHalf,
    theme,
    themeHalves,
  } = useTheme();
  const gt = useGT();
  const customThemes = useCustomThemes();
  const [isImportThemeOpen, setIsImportThemeOpen] = useState(false);

  return (
    <SettingsPageContainer>
      <SettingsSection id="appearance" title={gt`Colors & themes`} variant="plain" hideTitle>
        <div id={searchableSetting("theme").id}>
          <ThemeLibrary
            appearanceMode={appearanceMode}
            customThemes={customThemes}
            initialAppearance={resolvedTheme}
            refreshTheme={refreshTheme}
            isImportOpen={isImportThemeOpen}
            setAppearanceMode={setAppearanceMode}
            setTheme={setTheme}
            setThemeHalf={setThemeHalf}
            theme={theme}
            themeHalves={themeHalves}
            onImportOpenChange={setIsImportThemeOpen}
          />
        </div>
      </SettingsSection>

      <SettingsSection id="appearance-interface" title={gt`Interface`}>
        <ContrastRow />

        <ChatWidthRow />
        <HtmlPreviewWidthRow />
        <ThreadDetailsItemsRow />
        <SidebarRowLayoutRow />
        <EffortDisplayRow />
        <MathRenderingRow />
        <AdvancedSettings
          targetIds={[
            searchableSetting("panel-animations").id,
            searchableSetting("environment-identification").id,
            // Environment identification's search result lands on this section.
            "appearance-interface",
            searchableSetting("composer-context").id,
          ]}
        >
          <PanelAnimationsRow />
          <EnvironmentIdentificationRow />
          <ComposerContextRow />
        </AdvancedSettings>
      </SettingsSection>

      <TypographySection />
    </SettingsPageContainer>
  );
}
