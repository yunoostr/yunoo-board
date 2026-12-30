import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { msg, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { showDeviceToolVersions } from "../../features/devices/deviceToolVersions";
import { m } from "../../i18n/messages";
import { deviceEnvironment, deviceHostProbeAtom } from "../../state/device";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { NdEmptyState } from "../NdEmptyState";
import { NdRow, NdSectionTitle } from "../NdRow";
import { devicePreviewKey, type ListedDevice, listDevices } from "./device-list";
import { MenuItemsSheet } from "./MenuItemsSheet";

/** The phones and simulators the thread can use, by machine. */
export function DevicesScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly threadId: ThreadId }>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [menuOpen, setMenuOpen] = useState(false);
  const [starting, setStarting] = useState<ReadonlySet<string>>(() => new Set());
  const query = useEnvironmentQuery(deviceEnvironment.state({ environmentId, input: {} }));
  const list = useAtomCommand(deviceEnvironment.list);
  const open = useAtomCommand(deviceEnvironment.open, { reportFailure: false });
  const canOpen = useAtomValue(deviceEnvironment.open.permissionAtom(environmentId));
  const machine = useEnvironmentServerConfig(environmentId)?.environment.label;
  useAtomMount(deviceHostProbeAtom(environmentId));
  const state = query.data;
  const hosts = state === null ? [] : listDevices(state, threadId);

  const show = (deviceKey: string) =>
    navigation.navigate("ThreadDevicePreview", { environmentId, threadId, deviceKey });
  const start = async ({ key, device }: ListedDevice) => {
    setStarting((current) => new Set([...current, key]));
    const result = await open({
      environmentId,
      input: {
        threadId,
        hostId: device.hostId,
        deviceId: device.id,
        platform: device.platform,
      },
    });
    setStarting((current) => new Set([...current].filter((entry) => entry !== key)));
    if (result._tag === "Failure") {
      Dialog.alert(m(msg("Could not start the device")), String(Cause.squash(result.cause)));
      // A device can take a minute to start: only someone still waiting here is taken to it.
    } else if (navigation.isFocused()) {
      show(devicePreviewKey(result.value.hostId, result.value.deviceId));
    }
  };

  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={gt({ context: "screen title" })`Devices`}
        onBack={() => navigation.goBack()}
        actions={
          state === null
            ? []
            : [
                {
                  accessibilityLabel: gt`Device options`,
                  icon: "ellipsis",
                  onPress: () => setMenuOpen(true),
                },
              ]
        }
        hideBottomBorder
      />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: Math.max(insets.bottom, 10) + 8 }}
      >
        {hosts.length > 0 ? null : query.error !== null ? (
          <NdRow
            icon="server.rack"
            title={gt({ context: "a machine that cannot be reached" })`Not responding`}
            trailing={gt`Retry`}
            onPress={query.refresh}
          />
        ) : state === null ? (
          <View className="flex-1 items-center justify-center">
            <AppActivityIndicator colorClassName="accent-nd-muted" />
          </View>
        ) : (
          <NdEmptyState>{gt`No devices here`}</NdEmptyState>
        )}
        {hosts.map((host, index) => (
          <View key={host.id}>
            <NdSectionTitle first={index === 0}>
              {host.label ?? machine ?? gt`This machine`}
            </NdSectionTitle>
            {host.state === "ready" ? null : (
              <NdRow
                icon="server.rack"
                title={
                  host.state === "starting"
                    ? gt`Starting…`
                    : gt({ context: "a machine that cannot be reached" })`Not responding`
                }
                {...(host.state === "failed" && state?.supportsHostRetry
                  ? {
                      trailing: gt`Retry`,
                      onPress: () => void list({ environmentId, input: { retryHostId: host.id } }),
                    }
                  : {})}
              />
            )}
            {host.devices.map((entry) => {
              const busy = entry.state === "starting" || starting.has(entry.key);
              return (
                <NdRow
                  key={entry.key}
                  icon="iphone"
                  title={entry.device.name}
                  subtitle={
                    busy
                      ? gt`Starting…`
                      : entry.state === "on"
                        ? gt({ context: "a device that is running" })`On`
                        : gt({ context: "a device that is not running" })`Off`
                  }
                  chevron
                  disabled={busy || (entry.press === "start" && !canOpen)}
                  onPress={() => (entry.press === "show" ? show(entry.key) : void start(entry))}
                />
              );
            })}
          </View>
        ))}
      </ScreenScrollView>
      {menuOpen && state !== null ? (
        <MenuItemsSheet
          title={gt`Device tool versions`}
          groups={[
            state.hosts.map((host) => ({
              id: `versions:${host.id}`,
              title: host.kind === "local" ? (machine ?? host.label) : host.label,
              icon: "info.circle",
              onPress: () => showDeviceToolVersions(state, host.id),
            })),
            state.supportsToolInspection
              ? [
                  {
                    id: "check-device-tools",
                    title: gt`Check device tool versions`,
                    icon: "arrow.clockwise",
                    onPress: () => void list({ environmentId, input: { inspectOnly: true } }),
                  },
                ]
              : [],
          ]}
          onClosed={() => setMenuOpen(false)}
        />
      ) : null}
    </View>
  );
}
