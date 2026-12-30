import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { Bouille } from "../../components/Bouille";
import { ListRow } from "../../components/ui/ListRow";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  TextSizeSetting,
  TextStyleSettings,
} from "../../features/settings/appearance/sections/TextAppearanceSection";
import {
  PreviewOrb,
  themeName,
} from "../../features/settings/appearance/sections/ThemeAppearanceSection";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { MOBILE_THEME_OPTIONS, type MobileThemeAppearance } from "../../lib/mobileTheme";
import { getNewDesignColors } from "../colors";
import { ND } from "../metrics";
import { NdSheet } from "../NdSheet";
import { NdText } from "../NdText";

/** Three made-up bots, to show what the discussions look like. */
const SAMPLE_FACES = [
  { shape: "hand", color: "#e05a9c", accessory: "beret" },
  { shape: "ears", color: "#f08a3c", accessory: "headphones" },
  { shape: "cushion", color: "#3fb8a1", accessory: "glasses" },
] as const;

function AppearancePreview(props: { readonly appearance: MobileThemeAppearance }) {
  const { themeIds, themeVariablesByAppearance } = useAppearancePreferences();
  const { appearance } = props;
  const colors = getNewDesignColors(
    themeIds[appearance],
    appearance,
    themeVariablesByAppearance[appearance],
  );
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="w-full justify-center"
      style={{
        height: 140,
        gap: 9,
        paddingHorizontal: 18,
        borderRadius: 24,
        borderCurve: "continuous",
        backgroundColor: colors["--color-nd-bubble"],
      }}
    >
      {SAMPLE_FACES.map((face) => (
        <View key={face.shape} className="flex-row items-center" style={{ gap: 9 }}>
          <Bouille {...face} state="idle" size={26} still />
          <View
            className="rounded-full"
            style={{
              width: 62,
              height: 7,
              backgroundColor: colors["--color-nd-faint"],
              opacity: 0.35,
            }}
          />
        </View>
      ))}
    </View>
  );
}

/** Light and dark side by side. Choosing one stops following the phone. */
function AppearanceChoice() {
  const gt = useGT();
  const { isReady, setThemeMode, themeAppearance } = useAppearancePreferences();
  const labels = {
    light: gt({ context: "light appearance" })`Light`,
    dark: gt({ context: "dark appearance" })`Dark`,
  };
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={gt`Color scheme`}
      className="flex-row"
      style={{ gap: 12 }}
    >
      {(["light", "dark"] as const).map((appearance) => {
        const chosen = appearance === themeAppearance;
        return (
          <Pressable
            key={appearance}
            accessibilityRole="radio"
            accessibilityLabel={gt`${{ mode: labels[appearance] }} appearance`}
            accessibilityState={{ checked: chosen, disabled: !isReady }}
            disabled={!isReady}
            onPress={() => setThemeMode(appearance)}
            className="min-w-0 flex-1 items-center active:opacity-55"
            style={{ gap: 9 }}
          >
            <AppearancePreview appearance={appearance} />
            <NdText
              size="secondary"
              weight={chosen ? "semibold" : "regular"}
              className={chosen ? undefined : "text-nd-muted"}
            >
              {labels[appearance]}
            </NdText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One theme: its name chooses it for light and dark, each of its colors for one of them. */
function ThemeRow(props: { readonly theme: (typeof MOBILE_THEME_OPTIONS)[number] }) {
  const gt = useGT();
  const m = useMessages();
  const { isReady, setThemeIdForAppearance, setThemeIdForBothAppearances, themeIds } =
    useAppearancePreferences();
  const { theme } = props;
  const name = themeName(theme, m);
  const both = theme.id === themeIds.light && theme.id === themeIds.dark;
  return (
    <View
      className="w-full flex-row items-center"
      style={{ minHeight: ND.tallRow, paddingLeft: ND.gutter, paddingRight: ND.gutter - 6 }}
    >
      <Pressable
        accessibilityHint={gt`Sets both light and dark appearances`}
        accessibilityLabel={gt`${{ theme: name }} theme`}
        accessibilityRole="button"
        accessibilityState={{ disabled: !isReady, selected: both }}
        disabled={!isReady}
        onPress={() => setThemeIdForBothAppearances(theme.id)}
        className="min-w-0 flex-1 justify-center self-stretch active:opacity-55"
      >
        <NdText weight={both ? "semibold" : "regular"} numberOfLines={2}>
          {name}
        </NdText>
      </Pressable>
      {(["light", "dark"] as const).map((appearance) => {
        const chosen = theme.id === themeIds[appearance];
        return (
          <Pressable
            key={appearance}
            accessibilityHint={
              appearance === "light"
                ? gt`Sets the light appearance only`
                : gt`Sets the dark appearance only`
            }
            accessibilityLabel={
              appearance === "light"
                ? gt`${{ theme: name }} light theme`
                : gt`${{ theme: name }} dark theme`
            }
            accessibilityRole="button"
            accessibilityState={{ disabled: !isReady, selected: chosen }}
            disabled={!isReady}
            onPress={() => setThemeIdForAppearance(appearance, theme.id)}
            className="items-center justify-center active:opacity-55"
            style={{ width: ND.touch + 4, height: ND.touch + 4 }}
          >
            <View
              className={`rounded-full border-2 ${chosen ? "border-nd-text" : "border-transparent"}`}
              style={{ padding: 3 }}
            >
              <PreviewOrb appearance={appearance} sizeClassName="size-8" themeId={theme.id} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The start of the Appearance page. What the new design has no drawing for follows as rows. */
export function AppearanceHead(props: { readonly children?: ReactNode }) {
  const gt = useGT();
  const m = useMessages();
  const {
    appearance,
    isReady,
    setThemeMode,
    systemColorsAvailable,
    themeAppearance,
    themeIds,
    themeMode,
  } = useAppearancePreferences();
  const [sheet, setSheet] = useState<"colors" | "text" | null>(null);
  const themes = MOBILE_THEME_OPTIONS.filter(
    (theme) => theme.id !== "material-you" || systemColorsAvailable,
  );
  const nameOf = (id: string) => {
    const theme = MOBILE_THEME_OPTIONS.find((option) => option.id === id);
    return theme ? themeName(theme, m) : id;
  };
  const colors = [...new Set([themeIds.light, themeIds.dark])].map(nameOf).join(", ");
  const close = () => setSheet(null);
  return (
    <>
      <View style={{ gap: 14 }}>
        <AppearanceChoice />
        <SettingsSection>
          <ListToggleRow
            label={gt`Follow the phone`}
            disabled={!isReady}
            value={themeMode === "system"}
            onValueChange={(follow) => setThemeMode(follow ? "system" : themeAppearance)}
          />
          <ListRow
            label={gt({ context: "settings row for the app's color theme" })`Colors`}
            detail={colors}
            disabled={!isReady}
            onPress={() => setSheet("colors")}
          />
          <ListRow
            label={gt`Text size`}
            detail={gt`${{ size: appearance.baseFontSize }} pt`}
            disabled={!isReady}
            onPress={() => setSheet("text")}
          />
        </SettingsSection>
      </View>
      {props.children}
      <SettingsSection title={gt({ context: "settings section for text size" })`Text`}>
        <TextStyleSettings />
      </SettingsSection>
      <NdSheet
        open={sheet === "colors"}
        onClose={close}
        title={gt({ context: "settings row for the app's color theme" })`Colors`}
      >
        {themes.map((theme) => (
          <ThemeRow key={theme.id} theme={theme} />
        ))}
      </NdSheet>
      <NdSheet open={sheet === "text"} onClose={close} title={gt`Text size`}>
        <View style={{ paddingHorizontal: ND.gutter - 16 }}>
          <TextSizeSetting />
        </View>
      </NdSheet>
    </>
  );
}
