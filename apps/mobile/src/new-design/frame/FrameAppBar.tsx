import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState } from "react";

import type { AppBarProps } from "../../components/ui/AppBar.types";
import type { FrameHeaderItem } from "./header-items";
import type { FrameAppBarProps } from "./new-frame-context";
import { PageHeader } from "./PageHeader";

/** The items on the right of the bar, in the order the current bar gives them. */
export function appBarHeaderItems(props: AppBarProps): FrameHeaderItem[] {
  const { actions = [], menus = [], refresh, trailing, confirm } = props;
  return [
    ...actions.map((action): FrameHeaderItem => {
      const { accessibilityLabel, icon, ...rest } = action;
      return {
        ...rest,
        kind: "button",
        key: `action:${accessibilityLabel}`,
        label: accessibilityLabel,
        icon: { type: "symbol", name: icon },
      };
    }),
    ...(refresh
      ? [
          {
            kind: "button",
            key: "refresh",
            label: refresh.accessibilityLabel,
            icon: { type: "symbol", name: "arrow.clockwise" },
            disabled: refresh.disabled,
            // Pulling the page down refreshes it too.
            overflowOnly: true,
            onPress: refresh.onPress,
          } satisfies FrameHeaderItem,
        ]
      : []),
    ...menus.map((menu): FrameHeaderItem => ({
      kind: "menu",
      key: `menu:${menu.title}`,
      label: menu.title,
      title: menu.status,
      icon: { type: "symbol", name: menu.icon },
      items: menu.items,
    })),
    ...(trailing
      ? [{ kind: "custom", key: "trailing", element: trailing } satisfies FrameHeaderItem]
      : []),
    ...(confirm
      ? [
          {
            kind: "button",
            key: "confirm",
            label: confirm.label,
            disabled: confirm.disabled,
            loading: confirm.loading,
            prominent: true,
            onPress: confirm.onPress,
          } satisfies FrameHeaderItem,
        ]
      : []),
  ];
}

/** `AppBar` in a page of the new frame, on Android. iOS reads the screen's options instead. */
function FrameAppBar(props: FrameAppBarProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const { search, searchControl } = props;
  // Pages whose bar is a search field today have their title back, and the field behind its icon.
  const inline = search?.mode === "inline";
  const [inlineOpen, setInlineOpen] = useState(false);
  const back =
    props.onBack ??
    (!props.onClose && navigation.canGoBack() ? () => navigation.goBack() : undefined);
  return (
    <PageHeader
      title={props.title}
      titleContent={props.titleContent}
      subtitle={props.subtitle}
      subtitleAccent={props.subtitleAccent}
      back={back && !props.onClose ? { onPress: back } : null}
      leading={
        props.onClose
          ? [
              {
                kind: "button",
                key: "close",
                label: props.closeAccessibilityLabel ?? gt`Close`,
                icon: { type: "symbol", name: "xmark" },
                onPress: props.onClose,
              },
            ]
          : props.leading
            ? [{ kind: "custom", key: "leading", element: props.leading }]
            : []
      }
      items={appBarHeaderItems(props)}
      search={
        search && searchControl
          ? {
              open: inline ? inlineOpen || search.value !== "" : searchControl.searching,
              label: search.accessibilityLabel ?? search.placeholder,
              closeLabel: search.closeAccessibilityLabel,
              onOpen: inline ? () => setInlineOpen(true) : searchControl.open,
              onClose: inline
                ? () => {
                    search.onChangeText("");
                    setInlineOpen(false);
                  }
                : searchControl.close,
              field: searchControl.field,
            }
          : undefined
      }
    />
  );
}

export const renderFrameAppBar = (props: FrameAppBarProps) => <FrameAppBar {...props} />;
