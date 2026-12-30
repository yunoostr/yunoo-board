import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { Menu } from "../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
import { cn } from "../../lib/cn";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import { FrameIcon } from "./FrameIcon";
import {
  arrangeHeaderItems,
  type FrameHeaderButton,
  type FrameHeaderItem,
  type FrameHeaderMenu,
} from "./header-items";

/** What a control shows: its icon, or its label when it has none or is the page's main action. */
function ControlFace(props: { readonly item: FrameHeaderButton | FrameHeaderMenu }) {
  const { item } = props;
  if (item.kind === "button" && item.loading) {
    return (
      <View className="items-center justify-center" style={{ width: ND.touch, height: ND.touch }}>
        <AppActivityIndicator colorClassName="accent-nd-muted" />
      </View>
    );
  }
  const dimmed = item.disabled ? "opacity-40" : undefined;
  if (item.prominent) {
    return (
      <View
        className={cn("items-center justify-center rounded-full bg-nd-strong px-4", dimmed)}
        style={{ minHeight: ND.touch - 6, minWidth: ND.touch }}
      >
        {item.icon ? (
          <FrameIcon icon={item.icon} size={ND.icon} tintColorClassName="accent-nd-strong-text" />
        ) : (
          <NdText
            size="secondary"
            weight="semibold"
            className="text-nd-strong-text"
            numberOfLines={1}
          >
            {item.label}
          </NdText>
        )}
      </View>
    );
  }
  return (
    <View
      className={cn(
        "items-center justify-center rounded-full",
        item.kind === "button" && item.selected && "bg-nd-fill",
        dimmed,
      )}
      style={{ minWidth: ND.touch, height: ND.touch }}
    >
      {item.icon ? (
        <FrameIcon icon={item.icon} size={ND.headerIcon} tintColor={item.tintColor} />
      ) : (
        <NdText className="px-2" numberOfLines={1}>
          {item.label}
        </NdText>
      )}
    </View>
  );
}

export function FrameIconButton(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{
        disabled: props.disabled,
        selected: props.selected,
        busy: props.busy,
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="active:opacity-55"
    >
      {props.children}
    </Pressable>
  );
}

function FrameItem(props: { readonly item: FrameHeaderItem }) {
  const { item } = props;
  if (item.kind === "custom") {
    return (
      <View className="items-center justify-center" style={{ minHeight: ND.touch }}>
        {item.element}
      </View>
    );
  }
  if (item.kind === "button") {
    return (
      <FrameIconButton
        label={item.label}
        onPress={item.onPress}
        disabled={item.disabled || item.loading}
        selected={item.selected}
        busy={item.loading}
      >
        <ControlFace item={item} />
      </FrameIconButton>
    );
  }
  const face = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.label}
      accessibilityState={{ disabled: item.disabled }}
      disabled={item.disabled}
    >
      <ControlFace item={item} />
    </Pressable>
  );
  if (item.disabled) return face;
  return (
    <Menu
      title={item.title ?? item.label}
      actions={menuActionsFromAppBarItems(item.items)}
      onPressAction={({ nativeEvent }) => {
        const action = findAppBarMenuItem(item.items, nativeEvent.event);
        if (action && !action.disabled) action.onPress();
      }}
    >
      {face}
    </Menu>
  );
}

/** A header's controls: at most three, the others in a "More actions" menu. */
export function FrameHeaderItems(props: {
  readonly items: ReadonlyArray<FrameHeaderItem>;
  readonly max?: number;
}) {
  const gt = useGT();
  const items = arrangeHeaderItems(props.items, gt`More actions`, props.max);
  return items.length === 0 ? null : (
    <View className="flex-row items-center">
      {items.map((item) => (
        <FrameItem key={item.key} item={item} />
      ))}
    </View>
  );
}
