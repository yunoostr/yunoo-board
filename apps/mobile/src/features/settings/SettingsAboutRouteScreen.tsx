import { useGT, useLocale } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import * as Application from "expo-application";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import type { ComponentProps } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";

const SITE_URL = "https://code.yunoo.dev";

export function SettingsAboutRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={gt`About`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <AppSettingsSection />
      </ScrollView>
    </SettingsScreen>
  );
}

function AppSettingsSection() {
  const gt = useGT();
  const sitePrefix = useLocale().startsWith("fr") ? "/fr" : "";
  const version = Constants.expoConfig?.version ?? "0.0.0";
  // Match app.config.ts's production fallback to avoid mislabeling builds as development.
  const variant = (Constants.expoConfig?.extra?.appVariant as string | undefined) ?? "production";
  const variantLabel = variant === "production" ? "" : capitalize(variant);
  // An update brings its own version, and leaves the installed build as it is.
  const updateId = Updates.isEmbeddedLaunch ? null : Updates.updateId;
  const { isUpdatePending } = Updates.useUpdates();
  // EAS assigns build numbers remotely; only the installed binary knows its own.
  const build = Application.nativeBuildVersion;
  const withBuild = (value: string) => (build ? `${value} (${build})` : value);
  const runningVersion = updateId ? version : withBuild(version);
  const versionLabel = variantLabel ? `${runningVersion} · ${variantLabel}` : runningVersion;

  return (
    <SettingsSection title={gt({ context: "settings section about this mobile app" })`App`}>
      <SettingsRow icon="internaldrive" label={gt`Client Storage`} target="SettingsClientStorage" />
      <SettingsRow
        icon="doc.on.doc"
        label={gt`Open source licenses`}
        target="SettingsOpenSourceLicenses"
      />
      <SettingsRow
        icon="eye"
        label={gt`Privacy`}
        onPress={() => void tryOpenExternalUrl(`${SITE_URL}${sitePrefix}/privacy`)}
      />
      <SettingsRow
        icon="questionmark.bubble"
        label={gt`Support`}
        onPress={() => void tryOpenExternalUrl(`${SITE_URL}${sitePrefix}/support`)}
      />
      <VersionRow
        icon="info.circle"
        label={gt`Version`}
        value={versionLabel}
        note={
          isUpdatePending
            ? gt`An update is ready. Close Yunoo completely, then open it again to use it.`
            : undefined
        }
      />
      {updateId ? (
        <>
          <VersionRow
            icon="arrow.down.circle"
            label={gt({ context: "id of the update of this app that is running" })`Update`}
            value={updateId.slice(0, 8)}
          />
          <VersionRow
            icon="iphone"
            label={gt`Installed build`}
            value={withBuild(Application.nativeApplicationVersion ?? version)}
          />
        </>
      ) : null}
    </SettingsSection>
  );
}

function VersionRow(props: {
  readonly icon: ComponentProps<typeof SymbolView>["name"];
  readonly label: string;
  readonly value: string;
  readonly note?: string | undefined;
}) {
  return (
    <View className="flex-row items-center gap-4 p-4">
      <SymbolView
        name={props.icon}
        size={22}
        tintColorClassName="accent-icon"
        type="monochrome"
        weight="regular"
      />
      <View className="flex-1 gap-1">
        <View className="flex-row items-center gap-4">
          <Text className="flex-1 text-lg text-foreground">{props.label}</Text>
          <Text className="text-lg text-foreground-muted">{props.value}</Text>
        </View>
        {props.note ? <Text className="text-sm text-foreground-muted">{props.note}</Text> : null}
      </View>
    </View>
  );
}

function capitalize(value: string): string {
  return value.length > 0 ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}
