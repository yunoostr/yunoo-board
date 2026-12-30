import { part, plural, useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";

import { useHardwareBack } from "../../lib/backHandler";
import { ND } from "../metrics";
import { NdHeader, NdIconButton } from "../NdHeader";
import { NdIcon } from "../NdIcon";
import { useNewDesignTextStyle } from "../NdText";
import { FullScreenExit } from "./FullScreenExit";

type Address = {
  readonly url: string;
  /** The page takes orders from this phone. */
  readonly editable: boolean;
  readonly canGoBack: boolean;
  readonly onBack: () => void;
  readonly onReload: () => void;
  readonly onSubmit: (value: string) => void;
};

/** A thread's browser: the page over the whole width, its address at the foot. */
export function BrowserPage(props: {
  readonly title: string;
  readonly tabCount: number;
  /** Changes with the tab, so an address being typed never lands in another one. */
  readonly tabKey: string;
  readonly address: Address;
  readonly fullScreen: boolean;
  readonly onExitFullScreen: () => void;
  readonly onClose: () => void;
  readonly onOpenTabs: () => void;
  readonly onOpenOptions: (() => void) | null;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { fullScreen, onExitFullScreen, onOpenOptions } = props;
  useHardwareBack(fullScreen, () => {
    onExitFullScreen();
    return true;
  });
  return (
    <View className="flex-1 bg-nd-canvas">
      {fullScreen ? (
        <View style={{ height: insets.top }} />
      ) : (
        <NdHeader
          title={props.title}
          subtitle={
            props.tabCount > 0
              ? gt`${plural(
                  { count: props.tabCount },
                  {
                    one: part`${{ count: props.tabCount }} tab`,
                    other: part`${{ count: props.tabCount }} tabs`,
                  },
                )}`
              : undefined
          }
          onBack={props.onClose}
          trailing={
            <>
              {props.tabCount > 1 ? (
                <NdIconButton
                  icon="square.on.square"
                  label={gt({ context: "browser tabs menu" })`Tabs`}
                  onPress={props.onOpenTabs}
                />
              ) : null}
              {onOpenOptions ? (
                <NdIconButton
                  icon="ellipsis"
                  label={gt`Browser tab options`}
                  onPress={onOpenOptions}
                />
              ) : null}
            </>
          }
        />
      )}
      <View className="flex-1">{props.children}</View>
      {fullScreen ? (
        <FullScreenExit onPress={onExitFullScreen} />
      ) : (
        <AddressBar key={props.tabKey} {...props.address} />
      )}
    </View>
  );
}

function AddressBar(props: Address) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState<string | null>(null);
  const textStyle = useNewDesignTextStyle("body");
  const { color: placeholderColor } = useResolveClassNames("text-nd-faint");
  const foot = Math.max(insets.bottom, 10) + 4;
  return (
    // A field of the page itself also opens the keyboard: only this one lifts the bar.
    <KeyboardStickyView
      enabled={draft !== null}
      offset={{ closed: 0, opened: Math.max(0, foot - 8) }}
    >
      <View
        className="flex-row items-center bg-nd-canvas"
        style={{
          gap: 4,
          paddingTop: 8,
          paddingBottom: foot,
          paddingLeft: insets.left + 8,
          paddingRight: insets.right + ND.bubbleGutter,
        }}
      >
        <NdIconButton
          icon="arrow.left"
          label={gt({ context: "browser history" })`Back`}
          disabled={!props.canGoBack}
          onPress={props.onBack}
        />
        <View
          className="min-w-0 flex-1 flex-row items-center bg-nd-bubble"
          style={{ minHeight: ND.field, borderRadius: ND.field / 2, paddingLeft: 18 }}
        >
          <TextInput
            accessibilityLabel={gt({ context: "browser address bar" })`Address`}
            editable={props.editable}
            // At rest the scheme only takes room; editing starts from the whole address.
            value={draft ?? shortAddress(props.url)}
            onFocus={() => setDraft(props.url)}
            onChangeText={setDraft}
            onBlur={() => setDraft(null)}
            onSubmitEditing={() => {
              const value = draft ?? props.url;
              setDraft(null);
              props.onSubmit(value);
            }}
            placeholder={gt`Enter a URL`}
            placeholderTextColor={placeholderColor}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            selectTextOnFocus
            lineBreakModeIOS="middle"
            numberOfLines={1}
            className={draft === null ? "text-nd-muted" : "text-nd-text"}
            // A line height cuts the text of a one-line field on iOS.
            style={[textStyle, { lineHeight: undefined, flex: 1, minWidth: 0, paddingVertical: 8 }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Reload page`}
            disabled={!props.editable}
            onPress={props.onReload}
            className="items-center justify-center active:opacity-55 disabled:opacity-40"
            style={{ width: ND.touch, height: ND.touch }}
          >
            <NdIcon name="arrow.clockwise" size={20} tintColorClassName="accent-nd-muted" />
          </Pressable>
        </View>
      </View>
    </KeyboardStickyView>
  );
}

function shortAddress(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}
