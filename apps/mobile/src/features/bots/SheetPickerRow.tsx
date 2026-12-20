import { Pressable, View } from "react-native";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";

interface MenuAction {
  readonly id: string;
  readonly title: string;
  readonly state: "on" | "off";
  readonly attributes: { readonly disabled: boolean };
}

/** A row of a sheet's card: a label, its value and a chevron, opening a menu or a picker page. */
export function SheetPickerRow(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly value: string;
  readonly separated?: boolean;
  readonly disabled?: boolean;
  /** Opens a native menu of these actions; without them, `onPress` opens the picker. */
  readonly actions?: ReadonlyArray<MenuAction>;
  readonly onSelect?: (id: string) => void;
  readonly onPress?: () => void;
}) {
  const row = (
    <View
      className={cn(
        "min-h-14 flex-row items-center gap-3 px-4",
        props.separated && "border-t border-border-subtle",
        props.disabled && "opacity-45",
      )}
    >
      <SymbolView name={props.icon} size={20} tintColorClassName="accent-icon-muted" />
      <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>
        {props.label}
      </Text>
      <Text className="max-w-[50%] text-base text-foreground-muted" numberOfLines={1}>
        {props.value}
      </Text>
      <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
    </View>
  );
  const accessibilityLabel = `${props.label}, ${props.value}`;
  if (props.actions === undefined) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled: props.disabled === true }}
        disabled={props.disabled}
        className="active:opacity-70"
        onPress={props.onPress}
      >
        {row}
      </Pressable>
    );
  }
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      title={props.label}
      actions={[...props.actions]}
      onPressAction={({ nativeEvent }) => props.onSelect?.(nativeEvent.event)}
    >
      {row}
    </Menu>
  );
}
