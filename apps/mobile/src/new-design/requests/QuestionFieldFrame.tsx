import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import type { ComposerMediaSource } from "../../lib/composerImages";
import { ChatFieldButton, ChatSendButton } from "../chat/ChatComposer";
import { ChatSheet, ChatSheetGap } from "../chat/ChatSheet";
import { useCloseChatSheet } from "../chat/chatContext";
import { ND } from "../metrics";
import { NdRow } from "../NdRow";

export interface QuestionFieldFrameProps {
  /** The files joined, null while there are none. */
  readonly strip: ReactNode;
  readonly input: ReactNode;
  /** Null while this machine takes no files, or no answer. */
  readonly onPick: ((kind: ComposerMediaSource | "files") => void) | null;
  readonly canSend: boolean;
  readonly sendLabel: string;
  readonly onSend: () => void;
  /** Left out for a question that has to be answered. */
  readonly onDismiss?: () => void;
  readonly onStop?: () => void;
  readonly stopLabel: string;
}

/** What stands around the text of an answer: « + » beside it, and what sends it. */
export function QuestionFieldFrame(props: QuestionFieldFrameProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <View
      className="flex-row items-end"
      style={{ gap: 2, paddingLeft: 6, paddingRight: ND.bubbleGutter }}
    >
      <View style={{ paddingVertical: (ND.field - ND.touch) / 2 }}>
        <ChatFieldButton
          icon="plus"
          label={gt`Add to the answer`}
          iconSize={26}
          color="accent-nd-text"
          disabled={
            props.onPick === null && props.onDismiss === undefined && props.onStop === undefined
          }
          onPress={() => setOpen(true)}
        />
      </View>
      <View
        className="min-w-0 flex-1 overflow-hidden bg-nd-bubble"
        style={{ borderRadius: ND.field / 2 }}
      >
        {props.strip === null ? null : <View className="px-3 pt-3">{props.strip}</View>}
        <View className="flex-row items-end" style={{ minHeight: ND.field, paddingRight: 2 }}>
          <View className="min-w-0 flex-1">{props.input}</View>
          <View style={{ paddingVertical: (ND.field - ND.touch) / 2 }}>
            <ChatSendButton
              icon="arrow.up"
              label={props.sendLabel}
              disabled={!props.canSend}
              onPress={props.onSend}
            />
          </View>
        </View>
      </View>
      {open ? (
        <ChatSheet onClosed={() => setOpen(false)}>
          <QuestionMenu
            onPick={props.onPick}
            onDismiss={props.onDismiss}
            onStop={props.onStop}
            stopLabel={props.stopLabel}
          />
        </ChatSheet>
      ) : null}
    </View>
  );
}

/** The « + » of an answer: what to join, then the ways out of the question. */
function QuestionMenu(props: {
  readonly onPick: ((kind: ComposerMediaSource | "files") => void) | null;
  readonly onDismiss: (() => void) | undefined;
  readonly onStop: (() => void) | undefined;
  readonly stopLabel: string;
}) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const { onPick, onDismiss, onStop } = props;
  return (
    <>
      {onPick === null ? null : (
        <>
          <NdRow
            icon="photo"
            title={gt`Photo Library`}
            onPress={() => close(() => onPick("library"))}
          />
          <NdRow icon="camera" title={gt`Camera`} onPress={() => close(() => onPick("camera"))} />
          <NdRow
            icon="doc.text"
            title={gt`Choose Files`}
            onPress={() => close(() => onPick("files"))}
          />
          <ChatSheetGap />
        </>
      )}
      {onDismiss === undefined ? null : (
        <NdRow
          icon="arrow.right"
          title={gt`Pass without answering`}
          subtitle={gt`The agent goes on without your answer`}
          onPress={() => close(onDismiss)}
        />
      )}
      {onStop === undefined ? null : (
        <NdRow icon="stop.fill" title={props.stopLabel} onPress={() => close(onStop)} />
      )}
    </>
  );
}
