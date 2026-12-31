import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenu,
} from "@react-navigation/native-stack";
import type { ReactNode } from "react";
import type {
  HeaderBarButtonMailSearchToolbarItem,
  HeaderBarButtonSearchBarPlacementItem,
  SearchBarProps,
} from "react-native-screens";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { isAppSymbolName } from "../../components/ui/AppSymbol";
import type { FrameHeaderIcon, FrameHeaderItem } from "./header-items";

type ToolbarItem =
  | NativeStackHeaderItem
  | HeaderBarButtonMailSearchToolbarItem
  | HeaderBarButtonSearchBarPlacementItem;

type ItemProps = { readonly canGoBack?: boolean };

/** The part of a screen's options iOS screens describe their header with. */
export interface FrameHeaderOptions {
  readonly headerShown?: boolean;
  readonly title?: string;
  readonly headerTitle?: string | ((props: { children: string }) => ReactNode);
  readonly unstable_headerSubtitle?: string;
  readonly headerSubtitle?: string;
  readonly headerSubtitleStyle?: { readonly color?: string };
  readonly headerBackVisible?: boolean;
  readonly headerSearchBarOptions?: SearchBarProps;
  readonly unstable_headerLeftItems?: (props: ItemProps) => NativeStackHeaderItem[];
  readonly unstable_headerCenterItems?: () => NativeStackHeaderItem[];
  readonly unstable_headerRightItems?: (props: ItemProps) => NativeStackHeaderItem[];
  readonly unstable_headerToolbarItems?: () => ToolbarItem[];
}

export interface FrameHeaderModel {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly subtitle?: string;
  readonly subtitleAccent: boolean;
  /** Null when the page has nothing to go back to; "default" pops it. */
  readonly back: "default" | { readonly label: string; readonly onPress: () => void } | null;
  /** Leading items other than Back, such as a page's close button. */
  readonly leading: ReadonlyArray<FrameHeaderItem>;
  readonly items: ReadonlyArray<FrameHeaderItem>;
  /** What the page puts in the bar at its foot. */
  readonly toolbar: ReadonlyArray<FrameHeaderItem>;
  readonly search?: SearchBarProps;
}

type MenuEntry = NativeStackHeaderItemMenu["menu"]["items"][number];
type ButtonItem = Extract<NativeStackHeaderItem, { type: "button" }>;

function convertIcon(icon: ButtonItem["icon"]): FrameHeaderIcon | undefined {
  if (!icon) return undefined;
  if (icon.type === "image")
    return { type: "image", source: icon.source, tinted: icon.tinted !== false };
  // Without a drawing of ours, the control shows its label.
  return isAppSymbolName(icon.name) ? { type: "symbol", name: icon.name } : undefined;
}

function convertMenuItems(items: ReadonlyArray<MenuEntry>, id: string): AppBarMenuItem[] {
  return items.map((item, index): AppBarMenuItem => {
    const key = `${id}:${index}`;
    const icon = item.icon?.type === "sfSymbol" ? item.icon.name : undefined;
    if (item.type === "submenu") {
      return {
        id: key,
        title: item.label,
        icon,
        inline: item.inline,
        items: convertMenuItems(item.items, key),
      };
    }
    return {
      id: key,
      title: item.label,
      subtitle: item.description,
      icon,
      disabled: item.disabled,
      destructive: item.destructive,
      selected: item.state === "on",
      onPress: item.onPress,
    };
  });
}

function convertItems(items: ReadonlyArray<ToolbarItem>, prefix: string): FrameHeaderItem[] {
  return items.flatMap((item, index): FrameHeaderItem[] => {
    const key = `${prefix}:${index}`;
    switch (item.type) {
      case "custom":
        return [{ kind: "custom", key, element: item.element }];
      case "button":
        return [
          {
            kind: "button",
            key,
            label: item.accessibilityLabel ?? item.label,
            icon: convertIcon(item.icon),
            disabled: item.disabled,
            tintColor: item.tintColor,
            prominent: item.variant === "prominent",
            onPress: item.onPress,
          },
        ];
      case "menu":
        return [
          {
            kind: "menu",
            key,
            label: item.accessibilityLabel ?? item.label,
            title: item.menu.title,
            icon: convertIcon(item.icon),
            disabled: item.disabled,
            tintColor: item.tintColor,
            prominent: item.variant === "prominent",
            items: convertMenuItems(item.menu.items, key),
          },
        ];
      default:
        return [];
    }
  });
}

function isBackItem(item: FrameHeaderItem) {
  return (
    item.kind === "button" && item.icon?.type === "symbol" && item.icon.name === "chevron.left"
  );
}

/**
 * What the new header shows for a screen that describes its header for UIKit. Null when the
 * screen draws none.
 */
export function frameHeaderModel(
  options: FrameHeaderOptions,
  page: {
    readonly name: string;
    readonly canGoBack: boolean;
  },
): FrameHeaderModel | null {
  if (options.headerShown === false) return null;
  const itemProps = { canGoBack: page.canGoBack };
  const title =
    typeof options.headerTitle === "string" ? options.headerTitle : (options.title ?? "");
  const left = convertItems(options.unstable_headerLeftItems?.(itemProps) ?? [], "leading");
  // A screen that guards its back, or opened with nothing beneath, brings its own.
  const ownBack = left.find(isBackItem);
  // The current design hides Back on the Settings list, which is a tab there.
  const backVisible = options.headerBackVisible !== false || page.name === "Settings";
  return {
    title,
    titleContent:
      typeof options.headerTitle === "function"
        ? options.headerTitle({ children: title })
        : undefined,
    subtitle: options.unstable_headerSubtitle ?? options.headerSubtitle,
    subtitleAccent: options.headerSubtitleStyle?.color !== undefined,
    back:
      ownBack?.kind === "button"
        ? { label: ownBack.label, onPress: ownBack.onPress }
        : page.canGoBack && backVisible
          ? "default"
          : null,
    leading: left.filter((item) => item !== ownBack),
    items: convertItems(
      [
        ...(options.unstable_headerCenterItems?.() ?? []),
        ...(options.unstable_headerRightItems?.(itemProps) ?? []),
      ],
      "trailing",
    ),
    toolbar: convertItems(options.unstable_headerToolbarItems?.() ?? [], "toolbar"),
    search: options.headerSearchBarOptions,
  };
}
