import { settlePromise, squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { AsyncResult } from "effect/reactivity";
import * as Dialog from "../../components/ui/Dialog";
import { TextInputWrapper } from "expo-paste-input";
import { AppTextInput as TextInput } from "../../components/ui/AppText";
import { useNativePaste } from "../../lib/useNativePaste";
import {
  convertPastedImagesToAttachments,
  type ComposerMediaSource,
} from "../../lib/composerImages";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type ScopedThreadRef,
  type UserInputQuestion,
} from "@yunoo/contracts";
import { useAtomValue } from "@effect/atom-react";
import { View, type TextInputInstance, type TextStyle } from "react-native";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { ControlPill } from "../../components/ui/ControlPill";
import { cn } from "../../lib/cn";
import { QuestionFieldFrame } from "../../new-design/requests/QuestionFieldFrame";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { m } from "../../i18n/messages";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { useServerConfigs } from "../../state/entities";
import { appAtomRegistry } from "../../state/atom-registry";
import { takesAttachments } from "../../state/demo.logic";
import {
  appendComposerDraftAttachments,
  composerDraftsAtom,
  removeComposerDraftAttachment,
} from "../../state/use-composer-drafts";
import { questionAttachmentDraftKey } from "../../state/question-attachments";
import {
  pickQuestionAttachments,
  startQuestionImagePreparation,
} from "../../state/question-attachment-preparation";

/** How the new design lays out the field, whose text and files stay handled here. */
interface QuestionChatField {
  readonly placeholder: string;
  readonly accessibilityLabel: string;
  readonly inputStyle: TextStyle;
  /** What sends the answer, at the end of the field. */
  readonly button: ReactNode;
}

/** The files joined to an answer, which open and can be taken off. */
export function QuestionFiles(props: {
  readonly threadRef: ScopedThreadRef;
  readonly requestId: string;
  readonly questionId: string;
  readonly disabled: boolean;
}) {
  const { environmentId, threadId } = props.threadRef;
  const navigation = useNavigation();
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const drafts = useAtomValue(composerDraftsAtom);
  const key = questionAttachmentDraftKey(
    environmentId,
    threadId,
    props.requestId,
    props.questionId,
  );
  return (
    <>
      <ComposerAttachmentStrip
        environmentId={environmentId}
        attachments={drafts[key]?.attachments ?? []}
        onRemove={(id) => {
          if (!props.disabled) removeComposerDraftAttachment(key, id);
        }}
        onPressPreview={setPreviewFile}
        onPressVideo={(attachment, sourceIdentifier) =>
          setPreviewVideo({ type: "local", attachment, sourceIdentifier })
        }
        onPressDocument={(attachment) =>
          navigation.navigate("ThreadAttachment", {
            environmentId: String(environmentId),
            threadId: String(threadId),
            attachmentId: attachment.id,
            name: attachment.name,
            mimeType: attachment.mimeType,
            sizeBytes: String(attachment.sizeBytes),
            draftKey: key,
          })
        }
      />
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
      <VideoPreviewModal source={previewVideo} onRequestClose={() => setPreviewVideo(null)} />
    </>
  );
}

export function QuestionAttachments(props: {
  /** The thread that asks. */
  threadRef: ScopedThreadRef;
  requestId: string;
  question: UserInputQuestion;
  questions: ReadonlyArray<UserInputQuestion>;
  disabled: boolean;
  value: string;
  onChangeText: (value: string) => void;
  onInputFocusChange?: ((focused: boolean) => void) | undefined;
  /** The send button of the only question: the field's text or files are the whole answer. */
  send?: { readonly enabled: boolean; readonly onPress: () => void };
  chatField?: QuestionChatField;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.threadRef;
  const configs = useServerConfigs();
  const drafts = useAtomValue(composerDraftsAtom);
  const focusedRef = useRef(false);
  const onInputFocusChange = props.onInputFocusChange;
  // The caller keys this component by request and question, so unmounting ends any open
  // picker's scope.
  const pickerScope = useRef<{ active: boolean }>({ active: false });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- opens a scope that native picker and paste callbacks check, and closes it on unmount
  useEffect(() => {
    const scope = { active: true };
    pickerScope.current = scope;
    return () => {
      scope.active = false;
    };
  }, []);
  // Unmounted inputs never emit onBlur; explicitly release keyboard ownership.
  const releaseFocus = useEffectEvent(() => {
    if (focusedRef.current) onInputFocusChange?.(false);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- releases keyboard ownership on unmount, since an unmounted native input never emits blur
  useEffect(() => () => releaseFocus(), []);
  // A controlled value makes Fabric rebuild the native text on every keystroke, which discards
  // iOS's pending autocorrection. The input owns its text; the only outside write is an option
  // selection clearing the draft.
  const inputRef = useRef<TextInputInstance>(null);
  const [initialText] = useState(props.value);
  const nativeText = useRef(props.value);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- pushes an option selection's cleared draft into the uncontrolled native input
  useEffect(() => {
    if (props.value !== "" || nativeText.current === "") return;
    nativeText.current = "";
    inputRef.current?.clear();
  }, [props.value]);
  const key = questionAttachmentDraftKey(
    environmentId,
    threadId,
    props.requestId,
    props.question.id,
  );
  const append = (
    key: string,
    attachments: Parameters<typeof appendComposerDraftAttachments>[1],
  ) => {
    const current = appAtomRegistry.get(composerDraftsAtom);
    const otherCount = props.questions.reduce((count, question) => {
      const target = questionAttachmentDraftKey(
        environmentId,
        threadId,
        props.requestId,
        question.id,
      );
      return target === key ? count : count + (current[target]?.attachments.length ?? 0);
    }, 0);
    return appendComposerDraftAttachments(key, attachments, {
      maxAttachments: Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - otherCount),
    });
  };
  const paste = useNativePaste((uris) => {
    const scope = pickerScope.current;
    if (props.disabled || !configs.get(environmentId)) return;
    const preparation = startQuestionImagePreparation(key);
    void convertPastedImagesToAttachments({ uris })
      .then((result) =>
        preparation.complete(result, {
          isActive: () => scope.active,
          append: (attachments) => append(key, attachments),
        }),
      )
      .then(({ error, rejected }) => {
        const problems = [
          ...(error ? [error] : []),
          ...(rejected > 0 ? [gt`Too many attachments.`] : []),
        ];
        if (problems.length) Dialog.alert(gt`Could not paste image`, problems.join("\n\n"));
      })
      .catch((error) =>
        Dialog.alert(gt`Could not paste image`, errorDisplayMessage(error, m) ?? gt`Try again.`),
      )
      .finally(preparation.finish);
  });
  if (props.question.allowCustomAnswer === false) return null;
  const { send } = props;
  // A suggested text to edit, which can run over several lines.
  const editsText = props.question.initialAnswer !== undefined;
  const multiline = editsText || props.chatField !== undefined;
  const capabilities = configs.get(environmentId)?.environment.capabilities;
  const canAttach = capabilities !== undefined && takesAttachments(environmentId);
  const attachments = drafts[key]?.attachments ?? [];
  const pick = async (kind: ComposerMediaSource | "files") => {
    const scope = pickerScope.current;
    const picked = await settlePromise(async () => {
      const result = await pickQuestionAttachments({
        key,
        kind,
        maxUploadBytes: capabilities?.fileAttachments?.maxUploadBytes,
        isActive: () => scope.active,
        append: (attachments) => append(key, attachments),
      });
      if (result.error || result.rejected > 0)
        Dialog.alert(gt`Could not attach file`, result.error ?? gt`Too many attachments.`);
    });
    if (AsyncResult.isFailure(picked)) {
      const error = squashAtomCommandFailure(picked);
      Dialog.alert(gt`Could not attach file`, errorDisplayMessage(error, m) ?? gt`Try again.`);
    }
  };
  const { chatField } = props;
  const strip = (
    <QuestionFiles
      threadRef={props.threadRef}
      requestId={props.requestId}
      questionId={props.question.id}
      disabled={props.disabled}
    />
  );
  const input = (
    <TextInputWrapper onPaste={paste}>
      <TextInput
        ref={inputRef}
        defaultValue={initialText}
        multiline={multiline}
        submitBehavior={multiline ? "newline" : undefined}
        editable={!props.disabled}
        onChangeText={(text) => {
          nativeText.current = text;
          props.onChangeText(text);
        }}
        onFocus={() => {
          focusedRef.current = true;
          onInputFocusChange?.(true);
        }}
        onBlur={() => {
          focusedRef.current = false;
          onInputFocusChange?.(false);
        }}
        {...(send && !editsText
          ? {
              returnKeyType: "send" as const,
              onSubmitEditing: () => {
                if (send.enabled) send.onPress();
              },
            }
          : {})}
        placeholder={
          chatField?.placeholder ??
          (props.question.options.length > 0
            ? gt`Or answer in your own words`
            : gt`Type your answer`)
        }
        className={
          chatField === undefined
            ? "min-h-[44px] bg-transparent py-2.5 pr-3 font-sans text-base text-foreground"
            : "rounded-none border-0 bg-transparent font-sans text-nd-text"
        }
        style={chatField?.inputStyle}
        {...(chatField === undefined ? {} : { accessibilityLabel: chatField.accessibilityLabel })}
      />
    </TextInputWrapper>
  );
  if (chatField !== undefined) {
    return (
      <QuestionFieldFrame
        strip={attachments.length === 0 ? null : strip}
        input={input}
        button={chatField.button}
        onPick={canAttach && !props.disabled ? (kind) => void pick(kind) : null}
      />
    );
  }
  return (
    <View className="gap-2">
      {strip}
      <View className="flex-row items-end rounded-[24px] border border-input-border bg-input p-0.5">
        {canAttach ? (
          <ComposerAttachmentButton
            disabled={props.disabled}
            supportsFiles
            onPickMedia={pick}
            onPickFiles={() => pick("files")}
          />
        ) : null}
        <View className={cn("min-w-0 flex-1", !canAttach && "pl-3.5")}>{input}</View>
        {send ? (
          <ControlPill
            accessibilityLabel={gt`Submit answer`}
            icon="arrow.up"
            variant="primary"
            disabled={!send.enabled}
            onPress={send.onPress}
          />
        ) : null}
      </View>
    </View>
  );
}
