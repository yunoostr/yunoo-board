import { useAtomValue } from "@effect/atom-react";
import type { PushKind } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Linking } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { pushPermissionAtom, requestPushPermission } from "../push/pushPermission";
import { PUSH_KIND_OPTIONS, withKind } from "../push/pushKinds";
import { setPushKinds } from "../push/pushKindsRuntime";
import { DEFAULT_PUSH_KINDS } from "../push/pushRegistration";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function SettingsNotificationsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const permission = useAtomValue(pushPermissionAtom);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [requesting, setRequesting] = useState(false);
  const [failed, setFailed] = useState(false);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const kinds = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.pushKinds ?? DEFAULT_PUSH_KINDS)
    : DEFAULT_PUSH_KINDS;
  const switchable = permission === "granted" && preferencesReady;

  const labels: Record<PushKind, string> = {
    decision: gt`Decisions to make`,
    "pull-request-ready": gt`Pull requests ready`,
  };

  const change = async (kind: PushKind, on: boolean) => {
    const next = withKind(kinds, kind, on);
    setFailed(false);
    await savePreferences({ pushKinds: next });
    if (!(await setPushKinds(next, kinds))) {
      setFailed(true);
      await savePreferences({ pushKinds: kinds });
    }
  };

  const permissionStatus =
    permission === "granted"
      ? { label: gt({ context: "push permission status" })`Allowed`, action: null }
      : permission === "undetermined"
        ? {
            label: gt({ context: "push permission status" })`Not asked yet`,
            action: (
              <Button
                label={gt({ context: "button, turns on push notifications" })`Turn on`}
                tone="primary"
                size="compact"
                loading={requesting}
                onPress={() => {
                  setRequesting(true);
                  void requestPushPermission().finally(() => setRequesting(false));
                }}
              />
            ),
          }
        : permission === "denied"
          ? {
              label: gt({ context: "push permission status" })`Denied in the phone’s settings`,
              action: (
                <Button
                  label={gt`Open Settings`}
                  size="compact"
                  onPress={() => void Linking.openSettings()}
                />
              ),
            }
          : null;

  return (
    <SettingsScreen title={gt`Notifications`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {permissionStatus ? (
          <SettingsSection title={gt`Permission`}>
            <ListRowLayout
              icon="bell.badge"
              label={permissionStatus.label}
              accessory={permissionStatus.action}
            />
          </SettingsSection>
        ) : null}
        <SettingsSection title={gt`Notify me about`}>
          {PUSH_KIND_OPTIONS.map((kind) => (
            <SettingsSwitchRow
              key={kind}
              icon="bell.badge"
              label={labels[kind]}
              value={kinds.includes(kind)}
              disabled={!switchable}
              onValueChange={(on) => void change(kind, on)}
            />
          ))}
        </SettingsSection>
        {failed ? (
          <ErrorBanner
            message={gt`Could not update the notifications on every machine. Try again.`}
          />
        ) : null}
      </ScrollView>
    </SettingsScreen>
  );
}
