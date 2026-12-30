import { useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NdIconButton } from "../NdHeader";

/** The one thing drawn over a page or a device shown full screen: the way back. */
export function FullScreenExit(props: { readonly onPress: () => void }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  return (
    <View
      className="absolute rounded-full bg-nd-canvas"
      style={{ top: Math.max(insets.top, 4) + 8, right: insets.right + 8 }}
    >
      <NdIconButton
        icon="arrow.down.right.and.arrow.up.left"
        label={gt`Exit full screen`}
        onPress={props.onPress}
      />
    </View>
  );
}
