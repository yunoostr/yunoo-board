import { useIsFocused } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Keyboard, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SearchBarProps } from "react-native-screens";

import { SearchField } from "../../components/ui/SearchField";
import { useHardwareKeyboardCommand } from "../../features/keyboard/hardwareKeyboardCommands";
import { NativeColumnContent } from "../../native/NativeColumnContent.ios";
import { ND } from "../metrics";
import { FrameColumn } from "./FrameColumn";
import { FrameHeaderItems } from "./FrameHeaderItems";
import { FrameSurface, useFrameCanvas } from "./FrameSurface";
import { frameHeaderModel, type FrameHeaderModel, type FrameHeaderOptions } from "./header-options";
import { PageHeader, type FrameSearch } from "./PageHeader";

type TextEvent = Parameters<NonNullable<SearchBarProps["onChangeText"]>>[0];

/**
 * The search a screen asked UIKit for, as the header's own field. Screens drive theirs through
 * `ref`, so the field answers the same commands.
 */
function useFrameSearch(options: SearchBarProps | undefined): FrameSearch | undefined {
  const gt = useGT();
  const focused = useIsFocused();
  const [open, setOpen] = useState(options?.autoFocus === true);
  const [text, setText] = useState("");
  const inputRef = useRef<TextInputInstance>(null);
  const report = (value: string) => {
    setText(value);
    // UIKit's event carries more; screens read the text alone.
    options?.onChangeText?.({ nativeEvent: { text: value } } as TextEvent);
  };
  const forget = useEffectEvent(() => {
    if (text !== "") report("");
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a page that leaves takes its search with it: the tabs' store would filter the list the next time it opens, with no field to show why
  useEffect(() => () => forget(), []);
  const close = () => {
    Keyboard.dismiss();
    setOpen(false);
    if (text !== "") report("");
    options?.onCancelButtonPress?.({ nativeEvent: {} } as Parameters<
      NonNullable<SearchBarProps["onCancelButtonPress"]>
    >[0]);
  };
  useImperativeHandle(options?.ref, () => ({
    focus: () => {
      setOpen(true);
      inputRef.current?.focus();
    },
    blur: () => inputRef.current?.blur(),
    clearText: () => setText(""),
    toggleCancelButton: () => {},
    // A value set by the screen: shown, and not reported back to it.
    setText: (value) => {
      setText(value);
      if (value !== "") setOpen(true);
    },
    setActive: (active) => (active ? setOpen(true) : close()),
    cancelSearch: close,
  }));
  useHardwareKeyboardCommand(
    "focusSearch",
    () => {
      setOpen(true);
      inputRef.current?.focus();
      return true;
    },
    options !== undefined && focused,
  );
  if (!options) return undefined;
  const label = options.placeholder ?? gt({ context: "search field placeholder" })`Search`;
  return {
    open,
    label,
    onOpen: () => {
      setOpen(true);
      options.onFocus?.({ nativeEvent: {} } as Parameters<
        NonNullable<SearchBarProps["onFocus"]>
      >[0]);
    },
    onClose: close,
    field: (
      <SearchField
        inputRef={inputRef}
        accessibilityLabel={label}
        clearAccessibilityLabel={gt`Clear search`}
        placeholder={label}
        value={text}
        onChangeText={report}
        onSubmit={() =>
          options.onSearchButtonPress?.({ nativeEvent: { text } } as Parameters<
            NonNullable<SearchBarProps["onSearchButtonPress"]>
          >[0])
        }
      />
    ),
  };
}

function ScreenHeader(props: { readonly model: FrameHeaderModel; readonly onBack: () => void }) {
  const { model } = props;
  const search = useFrameSearch(model.search);
  return (
    <PageHeader
      title={model.title}
      titleContent={model.titleContent}
      subtitle={model.subtitle}
      subtitleAccent={model.subtitleAccent}
      back={model.back === "default" ? { onPress: props.onBack } : model.back}
      leading={model.leading}
      items={model.items}
      search={search}
    />
  );
}

/** What a page kept in UIKit's bottom toolbar: the main action, with the others around it. */
function ScreenToolbar(props: { readonly items: FrameHeaderModel["toolbar"] }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="items-center"
      style={{ paddingHorizontal: ND.bubbleGutter, paddingBottom: Math.max(insets.bottom, 10) }}
    >
      <FrameHeaderItems items={props.items} max={4} />
    </View>
  );
}

/** The root draws its large title and its column itself, on both platforms. */
const DRAW_OWN_HEADER: ReadonlySet<string> = new Set(["Home"]);

/** One page of the new frame on iOS: the shared header, then the page's current content. */
export function FrameScreen(props: {
  readonly name: string;
  readonly canGoBack: boolean;
  readonly options: FrameHeaderOptions & { readonly nativeContentInsetHorizontally?: boolean };
  readonly onBack: () => void;
  readonly children: ReactNode;
}) {
  const canvas = useFrameCanvas();
  const drawsOwnHeader = DRAW_OWN_HEADER.has(props.name);
  const model = drawsOwnHeader
    ? null
    : frameHeaderModel(props.options, { name: props.name, canGoBack: props.canGoBack });
  return (
    <FrameSurface>
      <View className="flex-1 bg-nd-canvas">
        {model ? <ScreenHeader model={model} onBack={props.onBack} /> : null}
        {drawsOwnHeader ? (
          props.children
        ) : model ? (
          <FrameColumn insetHorizontally={props.options.nativeContentInsetHorizontally}>
            {props.children}
          </FrameColumn>
        ) : (
          <NativeColumnContent
            backgroundColor={canvas}
            insetHorizontally={props.options.nativeContentInsetHorizontally}
          >
            {props.children}
          </NativeColumnContent>
        )}
        {model && model.toolbar.length > 0 ? <ScreenToolbar items={model.toolbar} /> : null}
      </View>
    </FrameSurface>
  );
}
