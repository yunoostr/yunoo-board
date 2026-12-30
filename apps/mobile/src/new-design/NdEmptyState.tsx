import type { ReactNode } from "react";
import { View } from "react-native";

import { ND } from "./metrics";
import { NdText } from "./NdText";

/** A page with nothing to show: a bot's face and one sentence, in the middle of what is left. */
export function NdEmptyState(props: {
  /** `ND.emptyFace` wide. */
  readonly face?: ReactNode;
  readonly children: string;
}) {
  return (
    <View
      className="flex-1 items-center justify-center"
      style={{ gap: 18, paddingHorizontal: ND.gutter }}
    >
      {props.face}
      <NdText className="text-center text-nd-muted">{props.children}</NdText>
    </View>
  );
}
