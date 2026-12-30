import type { DesignElements } from "@yunoo/client-runtime/state/design";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Modal, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NdIconButton } from "../../new-design/NdHeader";
import { type DesignPlace, DesignWebView } from "./DesignWebView";

/** One screen of the design as large as the phone, as if it were an app. A finger goes to the next. */
export function DesignTry(props: {
  readonly elements: DesignElements;
  readonly from: DesignPlace;
  readonly readFile: (asset: string) => Promise<string | null>;
  /** Says which screen it was left on. */
  readonly onClose: (end: DesignPlace) => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [from] = useState(props.from);
  const end = useRef(from);
  const close = () => props.onClose(end.current);
  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
    >
      <View className="flex-1 bg-nd-canvas">
        <DesignWebView
          elements={props.elements}
          place={from}
          isTrying
          readFile={props.readFile}
          canRead
          onShown={({ pageId, screenId }) => {
            end.current = { pageId, screenId };
          }}
          onFailed={close}
        />
        <View
          className="absolute rounded-full bg-nd-sheet/80"
          style={{ top: insets.top + 4, right: insets.right + 12 }}
        >
          <NdIconButton icon="xmark" label={gt`Close`} size={20} onPress={close} />
        </View>
      </View>
    </Modal>
  );
}
