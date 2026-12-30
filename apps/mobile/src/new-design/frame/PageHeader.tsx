import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScopedVariables, useResolveClassNames } from "uniwind";

import { HeaderItemsWidthContext } from "../../native/header-items-width";
import { ND } from "../metrics";
import { NdFade } from "../NdFade";
import { NdIconButton, TITLE_MAX_SCALE } from "../NdHeader";
import { NdText } from "../NdText";
import { useLargeText } from "../useLargeText";
import { FrameHeaderItems } from "./FrameHeaderItems";
import type { FrameHeaderItem } from "./header-items";

/** Search opened from a header: its field takes the title's place until it closes. */
export interface FrameSearch {
  readonly open: boolean;
  readonly label: string;
  readonly closeLabel?: string;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly field: ReactNode;
}

const SIDE = { left: 6, right: 8 };

/** A search field drawn as the new design's: a soft fill and no outline. */
export function FrameSearchField(props: { readonly children: ReactNode }) {
  const { backgroundColor } = useResolveClassNames("bg-nd-bubble");
  return (
    <ScopedVariables
      variables={{
        "--color-input": typeof backgroundColor === "string" ? backgroundColor : "transparent",
        "--color-input-border": "transparent",
      }}
    >
      {props.children}
    </ScopedVariables>
  );
}

export function searchItem(search: FrameSearch): FrameHeaderItem {
  return {
    kind: "button",
    key: "frame-search",
    label: search.label,
    icon: { type: "symbol", name: "magnifyingglass" },
    onPress: search.onOpen,
  };
}

export function BackButton(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <NdIconButton
      icon="chevron.left"
      label={props.label}
      size={ND.backIcon}
      onPress={props.onPress}
    />
  );
}

/** The one header of every page: no bar, no line, on the page's own background. */
export function PageHeader(props: {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly subtitle?: string | null;
  readonly subtitleAccent?: boolean;
  readonly back?: { readonly label?: string; readonly onPress: () => void } | null;
  /** Buttons before the title other than Back, such as Close. */
  readonly leading?: ReadonlyArray<FrameHeaderItem>;
  readonly items: ReadonlyArray<FrameHeaderItem>;
  readonly search?: FrameSearch;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [titleWidth, setTitleWidth] = useState<number | null>(null);
  const lines = useLargeText() ? 2 : 1;
  const { search } = props;
  const leading = props.leading ?? [];
  const hasStart = Boolean(props.back) || leading.length > 0;
  const items = search ? [searchItem(search), ...props.items] : props.items;
  return (
    <View
      className="z-10"
      style={{
        paddingTop: insets.top,
        paddingLeft: insets.left + (hasStart || search?.open ? SIDE.left : ND.gutter - 4),
        paddingRight: insets.right + SIDE.right,
      }}
    >
      <View className="flex-row items-center" style={{ minHeight: ND.header }}>
        {search?.open ? (
          <>
            <BackButton label={search.closeLabel ?? gt`Close search`} onPress={search.onClose} />
            <FrameSearchField>{search.field}</FrameSearchField>
          </>
        ) : (
          <>
            {props.back ? (
              <BackButton label={props.back.label ?? gt`Back`} onPress={props.back.onPress} />
            ) : null}
            <FrameHeaderItems items={leading} />
            <View
              className="min-w-0 flex-1 justify-center"
              style={{ paddingLeft: 4 }}
              onLayout={(event) => setTitleWidth(event.nativeEvent.layout.width - 4)}
            >
              {props.titleContent ? (
                // A title a screen draws itself sizes itself from what the header leaves it.
                <HeaderItemsWidthContext
                  value={titleWidth === null ? null : Math.max(0, width - titleWidth)}
                >
                  {props.titleContent}
                </HeaderItemsWidthContext>
              ) : (
                <>
                  <NdText
                    accessibilityRole="header"
                    weight="semibold"
                    maxFontSizeMultiplier={TITLE_MAX_SCALE}
                    numberOfLines={lines}
                  >
                    {props.title}
                  </NdText>
                  {props.subtitle ? (
                    <NdText
                      size="caption"
                      className={props.subtitleAccent ? "text-primary-text" : "text-nd-muted"}
                      maxFontSizeMultiplier={TITLE_MAX_SCALE}
                      numberOfLines={lines}
                    >
                      {props.subtitle}
                    </NdText>
                  ) : null}
                </>
              )}
            </View>
            <FrameHeaderItems items={items} />
          </>
        )}
      </View>
      <NdFade edge="top" />
    </View>
  );
}
