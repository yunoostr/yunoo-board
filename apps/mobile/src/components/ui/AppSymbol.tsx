import { type ColorValue, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { withUniwind } from "uniwind";

import { type AppSymbolIcon, ICON_BY_SYMBOL } from "./symbolIcons";

export type { SFSymbol } from "expo-symbols";

export type AppSymbolName = keyof typeof ICON_BY_SYMBOL;

const ICONS: Readonly<Record<AppSymbolName, AppSymbolIcon>> = ICON_BY_SYMBOL;

export interface AppSymbolViewProps {
  readonly name: AppSymbolName;
  readonly size?: number;
  readonly tintColor?: ColorValue;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
}

export function isAppSymbolName(name: string): name is AppSymbolName {
  return Object.prototype.hasOwnProperty.call(ICON_BY_SYMBOL, name);
}

function AppSymbolView({ name, tintColor, style, ...props }: AppSymbolViewProps) {
  const icon = ICONS[name];
  const filled = "filled" in icon;
  const Icon = filled ? icon.filled : icon;
  // react-native-svg applies style.transform to its inner path around (0,0), so a
  // rotated icon draws outside its box. Transform a wrapping View instead.
  const transformed = StyleSheet.flatten(style)?.transform !== undefined;
  const drawing = (
    <Icon {...props} color={tintColor} filled={filled} style={transformed ? undefined : style} />
  );
  return transformed ? <View style={style}>{drawing}</View> : drawing;
}

export const SymbolView = withUniwind(AppSymbolView);
