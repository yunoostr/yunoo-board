import { parseLabels } from "@yunoo/client-runtime/yunoo-issues";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppTextInput } from "../../components/ui/AppText";
import { ND } from "../metrics";
import { NdPill } from "../NdPill";
import { NdRow } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { NdText, useNewDesignTextStyle } from "../NdText";

/** The labels of an issue Yunoo keeps: any words, typed with commas between them. */
export function TypedLabelsRow(props: {
  readonly labels: ReadonlyArray<string>;
  readonly onChange?: (labels: ReadonlyArray<string>) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const textStyle = useNewDesignTextStyle("body");
  const { labels, onChange } = props;
  // The text being typed, while the sheet is open.
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const save = () => {
    setOpen(false);
    if (text === null) return;
    const next = parseLabels(text);
    if (next.join("\n") !== labels.join("\n")) onChange?.(next);
  };
  return (
    <>
      <NdRow
        icon="tag"
        title={gt`Labels`}
        trailing={labels.join(", ") || gt({ context: "no labels" })`None`}
        disabled={props.disabled}
        onPress={
          onChange
            ? () => {
                setText(labels.join(", "));
                setOpen(true);
              }
            : undefined
        }
      />
      <NdSheet open={open} onClose={() => setOpen(false)} title={gt`Labels`}>
        <View style={{ gap: 12, paddingHorizontal: ND.bubbleGutter }}>
          <AppTextInput
            autoFocus
            className="rounded-3xl border-0 bg-nd-bubble px-4 text-nd-text"
            style={[textStyle, { minHeight: ND.field }]}
            value={text ?? ""}
            onChangeText={setText}
            onSubmitEditing={save}
            returnKeyType="done"
            autoCapitalize="none"
            accessibilityLabel={gt`Labels`}
          />
          <NdText size="note" className="text-nd-muted" style={{ paddingHorizontal: 4 }}>
            {gt`Separate them with commas.`}
          </NdText>
          <NdPill
            strong
            label={gt({ context: "button, confirms a choice" })`Done`}
            onPress={save}
          />
        </View>
      </NdSheet>
    </>
  );
}
