import { TextInputWrapper } from "expo-paste-input";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import {
  ReviewCommentLines,
  useReviewCommentComposer,
  type ReviewCommentParams,
} from "../../features/review/useReviewCommentComposer";
import { ND } from "../metrics";
import { NdIconButton } from "../NdHeader";
import { NdPill } from "../NdPill";
import { NdText } from "../NdText";
import { changedFileName } from "../review/CodeFile";
import { NdField, NdRouteSheet, SheetNote } from "./NdRouteSheet";

/** A remark on the lines of a diff, kept for the next message of the thread. */
export function NdReviewCommentSheet(props: { readonly params: ReviewCommentParams }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const composer = useReviewCommentComposer(props.params);
  const { target, attachments } = composer;
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  return (
    <NdRouteSheet
      fullScreenOnAndroid
      title={gt`Add comment`}
      subtitle={
        target ? `${changedFileName(target.filePath)} · ${composer.selectionLabel}` : undefined
      }
      onClose={composer.dismissComposer}
    >
      {!target ? (
        <SheetNote>{gt`Select a diff line or range first.`}</SheetNote>
      ) : (
        <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
          <NdText
            size="note"
            className="text-nd-muted"
            ellipsizeMode="middle"
            numberOfLines={2}
            style={{ paddingHorizontal: ND.gutter, paddingBottom: 8 }}
          >
            {target.filePath}
          </NdText>
          <ReviewCommentLines
            selectedLines={composer.selectedLines}
            highlightedLinesById={composer.highlightedLinesById}
          />
          <View
            className="min-h-0 flex-1"
            style={{ gap: 10, paddingHorizontal: ND.bubbleGutter, paddingTop: 12 }}
          >
            <TextInputWrapper
              onPaste={composer.handleNativePaste}
              style={{ flex: 1, minHeight: 0 }}
            >
              <NdField
                autoFocus
                multiline
                scrollEnabled
                accessibilityLabel={gt({ context: "noun, field label" })`Comment`}
                placeholder={gt`Write a comment…`}
                value={composer.commentText}
                onChangeText={composer.setCommentText}
                style={{ flex: 1, minHeight: 0 }}
              />
            </TextInputWrapper>
            {attachments.length > 0 ? (
              <ComposerAttachmentStrip
                attachments={attachments}
                imageBorderRadius={16}
                imageSize={60}
                onPressPreview={setPreviewFile}
                removeButtonPlacement="gutter"
                onRemove={composer.removeAttachment}
              />
            ) : null}
          </View>
          <View
            className="flex-row items-center"
            style={{
              gap: 6,
              paddingLeft: ND.bubbleGutter - 6,
              paddingRight: ND.bubbleGutter,
              paddingTop: 10,
              paddingBottom: Math.max(insets.bottom, 10),
            }}
          >
            <NdIconButton
              icon="plus"
              label={gt`Add image`}
              onPress={() => void composer.handlePickImages()}
            />
            <NdPill
              strong
              className="flex-1"
              label={gt({ context: "verb, submit button" })`Comment`}
              disabled={!composer.canSubmit}
              onPress={composer.handleSubmit}
            />
          </View>
        </KeyboardAvoidingView>
      )}
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
    </NdRouteSheet>
  );
}
