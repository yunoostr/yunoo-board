import { useGT } from "gt-react";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useState } from "react";

import { useCustomThemes } from "../../../hooks/useCustomThemes";
import { useTheme } from "../../../hooks/useTheme";
import { getThemeDefinition } from "../../../themePalette";
import { AdvancedSettings } from "../../settings/AdvancedSettings";
import {
  ChatWidthRow,
  ComposerContextRow,
  ContrastRow,
  EffortDisplayRow,
  EnvironmentIdentificationRow,
  HtmlPreviewWidthRow,
  MathRenderingRow,
  PanelAnimationsRow,
} from "../../settings/AppearanceRows";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { useSearchableSetting } from "../../settings/settingsSearch";
import { SidebarNavigationSettings } from "../../settings/SidebarNavigationSettings";
import { SidebarRowLayoutRow } from "../../settings/SidebarRowLayoutRow";
import { STANDARD_THEME_CARDS } from "../../settings/ThemePreviewCircles";
import { ThemeLibrary } from "../../settings/ThemeSettings";
import { ThreadDetailsItemsRow } from "../../settings/ThreadDetailsItemsRow";
import { TypographySection } from "../../settings/TypographySettings";
import { Button } from "../../ui/button";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import { Segments } from "../Segments";
import { BarChoice } from "./BarChoice";

function ThemeRows() {
  const gt = useGT();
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
  const customThemes = useCustomThemes();
  const [colorsOpen, setColorsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const themeId = (resolvedTheme === "light" ? themeHalves?.light : themeHalves?.dark) ?? theme;
  const themeLabel = getThemeDefinition(themeId)?.label ?? STANDARD_THEME_CARDS[0]!.label;

  return (
    <>
      <SettingsRow
        id={searchableSetting("color-scheme").id}
        title={gt`Theme`}
        control={
          <Segments
            label={gt`Appearance mode`}
            value={appearanceMode}
            options={[
              { value: "system", label: gt`System`, icon: <MonitorIcon aria-hidden /> },
              { value: "light", label: gt`Light`, icon: <SunIcon aria-hidden /> },
              { value: "dark", label: gt`Dark`, icon: <MoonIcon aria-hidden /> },
            ]}
            onValueChange={(mode) => {
              if (setAppearanceMode(mode)) return;
              toastManager.add(
                stackedThreadToast({
                  type: "error",
                  title: gt`Couldn’t save theme selection`,
                  description: gt`Try again.`,
                }),
              );
            }}
          />
        }
      />
      <ChatWidthRow segmented />
      <EffortDisplayRow segmented />
      <PanelAnimationsRow />
      <SettingsRow
        id={searchableSetting("theme").id}
        title={gt`Colors`}
        description={gt`The palette of the app and of its code.`}
        control={
          <Button
            size="xs"
            variant="outline"
            aria-expanded={colorsOpen}
            aria-label={gt`Colors: ${{ theme: themeLabel }}`}
            onClick={() => setColorsOpen((open) => !open)}
          >
            {themeLabel}
          </Button>
        }
      >
        {colorsOpen ? (
          <div className="pt-3 pb-2">
            <ThemeLibrary
              modeTiles={false}
              appearanceMode={appearanceMode}
              customThemes={customThemes}
              initialAppearance={resolvedTheme}
              refreshTheme={refreshTheme}
              isImportOpen={importOpen}
              setAppearanceMode={setAppearanceMode}
              setTheme={setTheme}
              setThemeHalf={setThemeHalf}
              theme={theme}
              themeHalves={themeHalves}
              onImportOpenChange={setImportOpen}
            />
          </div>
        ) : null}
      </SettingsRow>
    </>
  );
}

/** Appearance in the new frame: the bar, what the app looks like, then the finer choices. */
export function AppearancePage() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  return (
    <SettingsPageContainer>
      <SettingsSection {...searchableSetting("bar")} variant="plain">
        <BarChoice />
      </SettingsSection>

      <SettingsSection id="appearance" title={gt`Display`}>
        <ThemeRows />
        <SidebarNavigationSettings />
        <ThreadDetailsItemsRow />
      </SettingsSection>

      <SettingsSection id="appearance-interface" title={gt`Interface`}>
        <ContrastRow />
        <HtmlPreviewWidthRow />
        <SidebarRowLayoutRow />
        <MathRenderingRow />
        <AdvancedSettings
          targetIds={[
            searchableSetting("environment-identification").id,
            // Environment identification's search result lands on this section.
            "appearance-interface",
            searchableSetting("composer-context").id,
          ]}
        >
          <EnvironmentIdentificationRow />
          <ComposerContextRow />
        </AdvancedSettings>
      </SettingsSection>

      <TypographySection />
    </SettingsPageContainer>
  );
}
