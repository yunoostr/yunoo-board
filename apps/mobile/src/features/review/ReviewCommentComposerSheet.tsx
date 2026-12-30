import { type StaticScreenProps } from "@react-navigation/native";
import { TextInputWrapper } from "expo-paste-input";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { KeyboardSheetBody } from "../../components/ui/KeyboardSheetBody";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
import { ControlPill } from "../../components/ui/ControlPill";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { NdReviewCommentSheet } from "../../new-design/git/NdReviewCommentSheet";
import {
  ReviewCommentLines,
  useReviewCommentComposer,
  type ReviewCommentParams,
} from "./useReviewCommentComposer";

export function ReviewCommentComposerSheet({ route }: StaticScreenProps<ReviewCommentParams>) {
  return useNewFrame() ? (
    <NdReviewCommentSheet params={route.params} />
  ) : (
    <CurrentReviewCommentSheet params={route.params} />
  );
}

function CurrentReviewCommentSheet(props: { readonly params: ReviewCommentParams }) {
  const gt = useGT();
  const composer = useReviewCommentComposer(props.params);
  const { target, attachments, dismissComposer } = composer;
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);

  return (
    <View className="flex-1 bg-sheet">
      <SheetHeader title={gt`Add Comment`} onClose={dismissComposer} />
      <KeyboardSheetBody
        toolbar={
          target ? (
            <>
              <ControlPill
                accessibilityLabel={gt`Add image`}
                icon="plus"
                onPress={() => void composer.handlePickImages()}
              />
              <View className="flex-1" />
              <ControlPill
                accessibilityLabel={gt({ context: "verb, submit button" })`Comment`}
                icon="arrow.up"
                label={gt({ context: "verb, submit button" })`Comment`}
                variant="primary"
                disabled={!composer.canSubmit}
                onPress={composer.handleSubmit}
              />
            </>
          ) : undefined
        }
      >
        {!target ? (
          <View className="rounded-[22px] border border-border bg-card px-4 py-5">
            <Text className="text-base font-yunoo-bold text-foreground">
              <T>No selection</T>
            </Text>
            <Text className="mt-1 text-sm leading-normal text-foreground-muted">
              <T>Select a diff line or range first.</T>
            </Text>
          </View>
        ) : (
          <View className="min-h-0 flex-1 gap-4">
            <View className="gap-1 px-1">
              <Text className="text-2xs font-yunoo-bold uppercase text-foreground-muted">
                {composer.selectionLabel}
              </Text>
              <Text
                className="font-mono text-xs leading-snug text-foreground-muted"
                ellipsizeMode="middle"
                numberOfLines={2}
              >
                {target.filePath}
              </Text>
            </View>

            <View className="overflow-hidden rounded-[22px] border border-border bg-card">
              <ReviewCommentLines
                selectedLines={composer.selectedLines}
                highlightedLinesById={composer.highlightedLinesById}
              />
            </View>

            <View className="min-h-0 flex-1 gap-2">
              <Text className="text-sm font-yunoo-bold text-foreground">
                <T context="noun, field label">Comment</T>
              </Text>
              <View className="min-h-[132px] flex-1 overflow-hidden rounded-[20px] border border-border bg-card">
                <View className="min-h-0 flex-1 px-4 pt-3.5">
                  <TextInputWrapper
                    onPaste={composer.handleNativePaste}
                    style={{ flex: 1, minHeight: 0 }}
                  >
                    <TextInput
                      autoFocus
                      multiline
                      scrollEnabled
                      placeholder={gt`Leave a comment...`}
                      textAlignVertical="top"
                      value={composer.commentText}
                      onChangeText={composer.setCommentText}
                      className="h-full min-h-0 flex-1 border-0 bg-transparent px-0 py-0 font-sans text-base"
                    />
                  </TextInputWrapper>
                </View>
                {attachments.length > 0 ? (
                  <View className="px-4 pb-3 pt-2">
                    <ComposerAttachmentStrip
                      attachments={attachments}
                      imageBorderRadius={16}
                      imageSize={60}
                      onPressPreview={setPreviewFile}
                      removeButtonPlacement="gutter"
                      onRemove={composer.removeAttachment}
                    />
                  </View>
                ) : null}
              </View>
            </View>
          </View>
        )}
      </KeyboardSheetBody>
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
    </View>
  );
}
