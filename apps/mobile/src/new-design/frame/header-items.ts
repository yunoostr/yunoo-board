import type { ReactNode } from "react";
import type { ColorValue, ImageSourcePropType } from "react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { AppSymbolName } from "../../components/ui/AppSymbol";

/** `name` is an SF Symbol name, as screens write them; `FrameIcon` draws it. */
export type FrameHeaderIcon =
  | { readonly type: "symbol"; readonly name: AppSymbolName }
  | { readonly type: "image"; readonly source: ImageSourcePropType; readonly tinted: boolean };

interface FrameHeaderControl {
  readonly key: string;
  readonly label: string;
  /** Without an icon the control shows its label. */
  readonly icon?: FrameHeaderIcon;
  readonly disabled?: boolean;
  readonly tintColor?: ColorValue;
  /** The page's main action, drawn filled. */
  readonly prominent?: boolean;
}

export interface FrameHeaderButton extends FrameHeaderControl {
  readonly kind: "button";
  readonly onPress: () => void;
  readonly loading?: boolean;
  readonly selected?: boolean;
  readonly subtitle?: string;
  readonly destructive?: boolean;
  /** Goes in the "More actions" menu even when there is room. */
  readonly overflowOnly?: boolean;
}

export interface FrameHeaderMenu extends FrameHeaderControl {
  readonly kind: "menu";
  /** Heads the open menu, in place of the label. */
  readonly title?: string;
  readonly items: ReadonlyArray<AppBarMenuItem>;
}

/** Something a screen draws itself, such as a progress wheel. */
export interface FrameHeaderCustom {
  readonly kind: "custom";
  readonly key: string;
  readonly element: ReactNode;
}

export type FrameHeaderItem = FrameHeaderButton | FrameHeaderMenu | FrameHeaderCustom;

/** What a page's header offers on its right, beside the title. */
export const MAX_HEADER_ITEMS = 3;

function symbolName(icon: FrameHeaderIcon | undefined): string | undefined {
  if (icon?.type !== "symbol") return undefined;
  return typeof icon.name === "string" ? icon.name : icon.name.ios;
}

function isMoreMenu(item: FrameHeaderItem): item is FrameHeaderMenu {
  return item.kind === "menu" && symbolName(item.icon)?.startsWith("ellipsis") === true;
}

// A wheel, the main action and what a screen draws itself mean nothing as a menu row.
function staysVisible(item: FrameHeaderItem) {
  return (
    item.kind === "custom" ||
    item.prominent === true ||
    (item.kind === "button" && item.loading === true)
  );
}

function menuRow(item: FrameHeaderButton | FrameHeaderMenu): AppBarMenuItem {
  const icon = symbolName(item.icon);
  if (item.kind === "menu") {
    return { id: item.key, title: item.label, icon, items: item.disabled ? [] : item.items };
  }
  return {
    id: item.key,
    title: item.label,
    icon,
    subtitle: item.subtitle,
    disabled: item.disabled,
    selected: item.selected,
    destructive: item.destructive,
    onPress: item.onPress,
  };
}

/**
 * The items a header shows, in their order: at most `max`, the others as rows of one "more" menu.
 * A page that already has such a menu keeps it, with those rows above its own.
 */
export function arrangeHeaderItems(
  items: ReadonlyArray<FrameHeaderItem>,
  moreLabel: string,
  max: number = MAX_HEADER_ITEMS,
): ReadonlyArray<FrameHeaderItem> {
  const more = items.find(isMoreMenu);
  const others = items.filter((item) => item !== more);
  const fixed = others.filter(staysVisible);
  const loose = others.filter(
    (item): item is FrameHeaderButton | FrameHeaderMenu => !staysVisible(item),
  );
  const direct = loose.filter((item) => item.kind === "menu" || item.overflowOnly !== true);
  const hidden = loose.length - direct.length;
  const fits = others.length - hidden + (more || hidden > 0 ? 1 : 0) <= max;
  const room = fits ? direct.length : Math.max(0, max - 1 - fixed.length);
  const shown = new Set<FrameHeaderItem>([...fixed, ...direct.slice(0, room)]);
  const rows = loose.filter((item) => !shown.has(item)).map(menuRow);
  const visible = others.filter((item) => shown.has(item));
  if (!more && rows.length === 0) return visible;
  const menu: FrameHeaderMenu = more
    ? { ...more, items: [...rows, ...more.items] }
    : {
        kind: "menu",
        key: "frame-more",
        label: moreLabel,
        icon: { type: "symbol", name: "ellipsis" },
        items: rows,
      };
  // The main action stays last, at the edge of the screen.
  const prominent = visible.findIndex((item) => item.kind !== "custom" && item.prominent === true);
  return prominent < 0
    ? [...visible, menu]
    : [...visible.slice(0, prominent), menu, ...visible.slice(prominent)];
}
