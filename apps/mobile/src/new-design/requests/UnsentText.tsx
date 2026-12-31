import { T, useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { AccessibilityInfo, Pressable, ScrollView, View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { ND } from "../metrics";
import { NdText } from "../NdText";

const MAX_TEXT_HEIGHT = 180;

/** What was typed as an answer and did not leave: it stays until the person is done with it. */
export function UnsentText({
  text,
  children,
  onErase,
}: {
  /** Empty when only files are left. */
  readonly text: string;
  /** The files that did not leave either. */
  readonly children?: ReactNode;
  readonly onErase: () => void;
}) {
  const gt = useGT();
  const copy = async () => {
    if (await tryCopyTextWithHaptic(text)) {
      AccessibilityInfo.announceForAccessibility(gt`Text copied`);
    } else Dialog.alert(gt`The text could not be copied`);
  };
  return (
    <View>
      <NdText size="secondary" className="text-nd-muted">
        {text === "" ? <T>Your files did not leave:</T> : <T>Your text did not leave:</T>}
      </NdText>
      {text === "" ? null : (
        <ScrollView
          className="grow-0"
          style={{ maxHeight: MAX_TEXT_HEIGHT }}
          nestedScrollEnabled
          alwaysBounceVertical={false}
        >
          <NdText size="secondary" selectable>
            {text}
          </NdText>
        </ScrollView>
      )}
      {children}
      <View className="flex-row flex-wrap" style={{ columnGap: 20 }}>
        {text === "" ? null : (
          <QuietLink
            label={gt({ context: "button, copies a text" })`Copy`}
            onPress={() => void copy()}
          />
        )}
        <QuietLink
          label={gt({ context: "button, erases a text that was kept" })`Erase`}
          onPress={onErase}
        />
      </View>
    </View>
  );
}

function QuietLink(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className="justify-center active:opacity-55"
      style={{ minHeight: ND.touch, minWidth: ND.touch }}
    >
      <NdText size="secondary" className="text-nd-muted underline">
        {props.label}
      </NdText>
    </Pressable>
  );
}
