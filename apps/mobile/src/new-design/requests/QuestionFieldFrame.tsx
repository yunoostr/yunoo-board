import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import type { ComposerMediaSource } from "../../lib/composerImages";
import { ChatSheet } from "../chat/ChatSheet";
import { useCloseChatSheet } from "../chat/chatContext";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";

/** The field of a question's card, with the files joined over it and the button that sends. */
export function QuestionFieldFrame(props: {
  /** The files joined, null while there are none. */
  readonly strip: ReactNode;
  readonly input: ReactNode;
  readonly button: ReactNode;
  /** Null while this machine takes no files, or no answer. */
  readonly onPick: ((kind: ComposerMediaSource | "files") => void) | null;
}) {
  return (
    <>
      {props.strip === null ? null : <View className="pt-2">{props.strip}</View>}
      <View className="flex-row items-end">
        <View className="min-w-0 flex-1">{props.input}</View>
        <AddFiles onPick={props.onPick} />
        <View className="shrink-0">{props.button}</View>
      </View>
    </>
  );
}

function AddFiles(props: {
  readonly onPick: ((kind: ComposerMediaSource | "files") => void) | null;
}) {
  const { onPick } = props;
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Attach files`}
        accessibilityState={{ disabled: onPick === null }}
        disabled={onPick === null}
        onPress={() => setOpen(true)}
        className="shrink-0 items-center justify-center active:opacity-55 disabled:opacity-40"
        style={{ width: ND.touch, height: ND.touch }}
      >
        <NdIcon name="plus" size={22} tintColorClassName="accent-nd-muted" />
      </Pressable>
      {open && onPick !== null ? (
        <ChatSheet onClosed={() => setOpen(false)}>
          <FileSources onPick={onPick} />
        </ChatSheet>
      ) : null}
    </>
  );
}

function FileSources(props: { readonly onPick: (kind: ComposerMediaSource | "files") => void }) {
  const gt = useGT();
  const close = useCloseChatSheet();
  const row = (
    icon: "photo" | "camera" | "doc.text",
    title: string,
    kind: "library" | "camera" | "files",
  ) => <NdRow icon={icon} title={title} onPress={() => close(() => props.onPick(kind))} />;
  return (
    <>
      {row("photo", gt`Photo Library`, "library")}
      {row("camera", gt`Camera`, "camera")}
      {row("doc.text", gt`Choose Files`, "files")}
    </>
  );
}
