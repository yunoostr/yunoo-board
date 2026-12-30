import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { ChatSheet, ChatSheetTitle } from "../chat/ChatSheet";
import { useCloseChatSheet } from "../chat/chatContext";
import { ND } from "../metrics";
import { NdIconButton } from "../NdHeader";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";

/** A plan a bot proposes, whole, as a message of the conversation. */
export function PlanBubble(props: {
  readonly title: string;
  /** What a copy takes: the plan as it was written. */
  readonly text: string;
  /** Null while this person or this thread cannot write in the project. */
  readonly onSave: (() => void) | null;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <View
      className="mb-3 bg-nd-bubble"
      style={{ borderRadius: ND.bubbleRadius, padding: 16, gap: 10 }}
    >
      <View className="flex-row items-start gap-2">
        <View className="min-w-0 flex-1">
          <NdText size="secondary" className="text-nd-muted">
            {gt`Proposed plan`}
          </NdText>
          <NdText accessibilityRole="header" weight="semibold" className="text-[19px]">
            {props.title}
          </NdText>
        </View>
        <View className="-mr-3 -mt-2">
          <NdIconButton icon="ellipsis" label={gt`Plan actions`} onPress={() => setOpen(true)} />
        </View>
      </View>
      {props.children}
      {open ? (
        <ChatSheet onClosed={() => setOpen(false)}>
          <PlanMenu title={props.title} text={props.text} onSave={props.onSave} />
        </ChatSheet>
      ) : null}
    </View>
  );
}

function PlanMenu(props: {
  readonly title: string;
  readonly text: string;
  readonly onSave: (() => void) | null;
}) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const { onSave } = props;
  return (
    <>
      <ChatSheetTitle title={props.title} />
      <NdRow
        icon="doc.on.doc"
        title={gt`Copy plan`}
        onPress={() => close(() => copyTextWithHaptic(props.text))}
      />
      {onSave === null ? null : (
        <NdRow icon="folder" title={gt`Save to workspace`} onPress={() => close(onSave)} />
      )}
    </>
  );
}
