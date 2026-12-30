import { useGT } from "gt-react-native";
import { Platform } from "react-native";
import { AndroidNavigationAppearanceSection } from "./appearance/sections/AndroidNavigationAppearanceSection";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { CodeAppearanceSection } from "./appearance/sections/CodeAppearanceSection";
import { TerminalAppearanceSection } from "./appearance/sections/TerminalAppearanceSection";
import { TextAppearanceSection } from "./appearance/sections/TextAppearanceSection";
import { ThemeAppearanceSection } from "./appearance/sections/ThemeAppearanceSection";
import { ToolCallsAppearanceSection } from "./appearance/sections/ToolCallsAppearanceSection";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { AppearanceHead } from "../../new-design/settings/AppearanceHead";
import { useRowForm } from "../../new-design/rows/row-form-context";

/** Theme, navigation bar and text, which the new design asks in its own way. */
function AppearanceStart() {
  const rowForm = useRowForm();
  const navigation = Platform.OS === "android" ? <AndroidNavigationAppearanceSection /> : null;
  if (rowForm) return <AppearanceHead>{navigation}</AppearanceHead>;
  return (
    <>
      <ThemeAppearanceSection />
      {navigation}
      <TextAppearanceSection />
    </>
  );
}

export function SettingsAppearanceRouteScreen() {
  const gt = useGT();
  const newFrame = useNewFrame();
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={gt`Appearance`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        <AppearanceStart />
        <TerminalAppearanceSection />
        <CodeAppearanceSection />
        <ToolCallsAppearanceSection />
        {newFrame ? null : (
          <SettingsSection>
            <SettingsRow
              icon="text.alignleft"
              label={gt`Thread rows`}
              target="SettingsThreadRows"
            />
          </SettingsSection>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
