import { useNavigation } from "@react-navigation/native";
import type { DevicePlatform } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { NdHeader, NdIconButton } from "../NdHeader";
import { NdIcon } from "../NdIcon";
import { NdPageActions } from "../NdPill";
import { NdText } from "../NdText";
import { FullScreenExit } from "./FullScreenExit";
import { type MenuLeaf, MenuItemsSheet } from "./MenuItemsSheet";

/** A device a thread runs, as large as the screen lets it, with its own buttons at the foot. */
export function DevicePage(props: {
  readonly title: string;
  readonly subtitle: string | undefined;
  readonly platform: DevicePlatform | null;
  /** Everything today's menu of the device does. */
  readonly controls: ReadonlyArray<MenuLeaf>;
  readonly otherDevices: ReadonlyArray<MenuLeaf>;
  /** The device takes touches and buttons. */
  readonly connected: boolean;
  readonly onHome: () => void;
  readonly fullScreen: boolean;
  readonly onFullScreen: (on: boolean) => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [buttonsHidden, setButtonsHidden] = useState(false);
  const { controls, connected, fullScreen, onFullScreen } = props;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the system bars are native screen options, off by default on this route
  useEffect(() => {
    navigation.setOptions({
      statusBarHidden: fullScreen,
      navigationBarHidden: fullScreen,
      autoHideHomeIndicator: fullScreen,
    });
  }, [navigation, fullScreen]);
  const byId = (id: string) => controls.find((item) => item.id === id);
  const back = byId("back");
  const apps = byId("app-switcher");
  const rotate = byId("rotate");
  const shutdown = byId("shutdown");
  const inPage = new Set(["back", "app-switcher", "rotate", "shutdown", "reload"]);
  const reload = byId("reload");
  return (
    <View className="flex-1 bg-nd-canvas">
      {fullScreen ? null : (
        <NdHeader
          title={props.title}
          {...(props.subtitle === undefined ? {} : { subtitle: props.subtitle })}
          onBack={props.onClose}
          trailing={
            <NdIconButton
              icon="ellipsis"
              label={gt`Device options`}
              onPress={() => setMenuOpen(true)}
            />
          }
        />
      )}
      <View className="flex-1">{props.children}</View>
      {fullScreen ? (
        <FullScreenExit onPress={() => onFullScreen(false)} />
      ) : buttonsHidden || props.platform === null ? null : (
        <NdPageActions>
          {back ? (
            <DeviceButton
              icon="arrow.left"
              label={gt({ context: "Android back button" })`Back`}
              disabled={!connected}
              onPress={back.onPress}
            />
          ) : null}
          <DeviceButton
            icon="house"
            label={gt({ context: "device home button" })`Home`}
            disabled={!connected}
            onPress={props.onHome}
          />
          {apps ? (
            <DeviceButton
              icon="square.grid.2x2"
              label={gt({ context: "the open apps of a phone, on a button" })`Apps`}
              disabled={!connected}
              onPress={apps.onPress}
            />
          ) : null}
          {rotate ? (
            <DeviceButton
              icon="arrow.clockwise"
              label={gt({ context: "verb, turn the device on its side" })`Rotate`}
              disabled={!connected}
              onPress={rotate.onPress}
            />
          ) : null}
        </NdPageActions>
      )}
      {menuOpen ? (
        <MenuItemsSheet
          title={props.title}
          groups={[
            props.otherDevices,
            [
              ...(reload ? [reload] : []),
              {
                id: "full-screen",
                title: gt`Full screen`,
                icon: "arrow.up.left.and.arrow.down.right",
                onPress: () => onFullScreen(true),
              },
              {
                id: "buttons",
                title: buttonsHidden ? gt`Show buttons` : gt`Hide buttons`,
                icon: buttonsHidden ? "eye" : "eye.slash",
                onPress: () => setButtonsHidden(!buttonsHidden),
              },
              ...controls.filter((item) => !inPage.has(item.id)),
            ],
            shutdown ? [{ ...shutdown, icon: "xmark" }] : [],
          ]}
          onClosed={() => setMenuOpen(false)}
        />
      ) : null}
    </View>
  );
}

function DeviceButton(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="min-w-0 flex-1 items-center justify-center active:opacity-55 disabled:opacity-40"
      style={{ gap: 4, minHeight: 56 }}
    >
      <NdIcon name={props.icon} tintColorClassName="accent-nd-muted" />
      <NdText size="caption" className="text-center text-nd-muted" numberOfLines={2}>
        {props.label}
      </NdText>
    </Pressable>
  );
}
