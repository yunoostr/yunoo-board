import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { useGT, plural, part } from "gt-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import * as Dialog from "../../components/ui/Dialog";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { DraftComposerImageAttachment } from "../../lib/composerImages";
import { convertPastedImagesToAttachments, pickComposerImages } from "../../lib/composerImages";
import { useNativePaste } from "../../lib/useNativePaste";
import { scheduleUnusedComposerAttachmentCleanup } from "../../state/use-composer-drafts";
import { setPendingConnectionError } from "../../state/use-remote-environment-registry";
import { appendReviewCommentToDraft } from "../../state/use-thread-composer-state";
import {
  clearReviewCommentTarget,
  reviewCommentComposerDraft,
  getReviewUnifiedLineNumber,
  getSelectedReviewCommentLines,
  useReviewCommentTarget,
} from "./reviewCommentSelection";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { changeTone, DiffTokenText, ReviewChangeBar } from "./reviewDiffRendering";
import { highlightReviewSelectedLines } from "./highlightReviewSelectedLines";
import type { ReviewRenderableLineRow } from "./reviewModel";

const REVIEW_COMMENT_PREVIEW_MAX_LINES = 5;
const NO_LINES: ReadonlyArray<ReviewRenderableLineRow> = [];
const NO_HIGHLIGHTS: ReturnType<typeof highlightReviewSelectedLines> = {};

export interface ReviewCommentParams {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** A comment being written on lines of a diff. It goes to the draft of the next message. */
export function useReviewCommentComposer(params: ReviewCommentParams) {
  const navigation = useNavigation();
  const gt = useGT();
  const { themeAppearance: selectedTheme } = useAppearancePreferences();
  const target = useReviewCommentTarget();
  const { environmentId, threadId } = params;
  const [commentText, setCommentText] = useState("");
  const [attachments, setAttachments] = useState<ReadonlyArray<DraftComposerImageAttachment>>([]);
  const attachmentsRef = useRef(attachments);
  const isMountedRef = useRef(true);
  // Store file references before React commits, so closing the sheet can release them.
  const replaceAttachments = (next: ReadonlyArray<DraftComposerImageAttachment>) => {
    attachmentsRef.current = next;
    setAttachments(next);
  };
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- releases owned image files when the sheet unmounts
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      scheduleUnusedComposerAttachmentCleanup(attachmentsRef.current);
    };
  }, []);

  function appendImages(images: ReadonlyArray<DraftComposerImageAttachment>): void {
    if (!isMountedRef.current) {
      scheduleUnusedComposerAttachmentCleanup(images);
      return;
    }
    if (images.length > 0) {
      replaceAttachments([...attachmentsRef.current, ...images]);
    }
  }
  const { selectedLines, highlightedLinesById } = useMemo(() => {
    if (!target) return { selectedLines: NO_LINES, highlightedLinesById: NO_HIGHLIGHTS };
    const lines = getSelectedReviewCommentLines(target);
    return {
      selectedLines: lines,
      highlightedLinesById: highlightReviewSelectedLines({
        filePath: target.filePath,
        lines,
        theme: selectedTheme,
      }),
    };
  }, [selectedTheme, target]);
  const firstLine = selectedLines[0] ?? null;
  const lastLine = selectedLines[selectedLines.length - 1] ?? null;
  const firstNumber = firstLine ? getReviewUnifiedLineNumber(firstLine) : null;
  const lastNumber = lastLine ? getReviewUnifiedLineNumber(lastLine) : null;
  const canSubmit =
    commentText.trim().length > 0 && target !== null && !!environmentId && !!threadId;
  const selectionLabel =
    selectedLines.length === 1
      ? firstNumber !== null
        ? gt`Line ${{ line: firstNumber }}`
        : gt`File comment`
      : firstNumber !== null && lastNumber !== null && firstNumber < lastNumber
        ? gt`Lines ${{ first: firstNumber }}-${{ last: lastNumber }}`
        : gt`${plural(
            { count: selectedLines.length },
            {
              one: part`${{ count: selectedLines.length }} lines selected`,
              other: part`${{ count: selectedLines.length }} lines selected`,
            },
          )}`;
  const dismissComposer = () => {
    clearReviewCommentTarget();
    navigation.goBack();
  };
  const handleNativePaste = useNativePaste((uris) => {
    void (async () => {
      const result = await convertPastedImagesToAttachments({
        uris,
        existingCount: attachmentsRef.current.length,
      }).catch((error: unknown) => {
        console.error("[review comment] error converting pasted images", error);
        return null;
      });
      if (result === null) return;
      appendImages(result.attachments);
      if (result.error && isMountedRef.current) {
        Dialog.alert(gt`Could not paste image`, result.error);
      }
    })();
  });

  async function handlePickImages(): Promise<void> {
    const result = await pickComposerImages({ existingCount: attachmentsRef.current.length });
    appendImages(result.images);
    if (result.error && isMountedRef.current) {
      setPendingConnectionError(result.error);
    }
  }

  const handleSubmit = () => {
    if (!target || !environmentId || !threadId || commentText.trim().length === 0) {
      return;
    }

    appendReviewCommentToDraft({
      environmentId,
      threadId,
      draft: reviewCommentComposerDraft(target, commentText),
      attachments: attachmentsRef.current,
    });
    scheduleUnusedComposerAttachmentCleanup(attachmentsRef.current);
    replaceAttachments([]);
    dismissComposer();
  };

  return {
    target,
    selectionLabel,
    selectedLines,
    highlightedLinesById,
    commentText,
    setCommentText,
    attachments,
    removeAttachment: (imageId: string) => {
      const current = attachmentsRef.current;
      const removed = current.find((image) => image.id === imageId);
      replaceAttachments(current.filter((image) => image.id !== imageId));
      if (removed) {
        scheduleUnusedComposerAttachmentCleanup([removed]);
      }
    },
    canSubmit,
    dismissComposer,
    handleNativePaste,
    handlePickImages,
    handleSubmit,
  };
}

/** The lines being commented, a few at a time. */
export function ReviewCommentLines(props: {
  readonly selectedLines: ReadonlyArray<ReviewRenderableLineRow>;
  readonly highlightedLinesById: ReturnType<typeof highlightReviewSelectedLines>;
}) {
  const { selectedLines, highlightedLinesById } = props;
  const { width } = useWindowDimensions();
  const { codeSurface } = useAppearanceCodeSurface();
  const previewHeight = Math.max(
    Math.min(selectedLines.length, REVIEW_COMMENT_PREVIEW_MAX_LINES) * codeSurface.rowHeight,
    codeSurface.rowHeight,
  );
  const previewViewportWidth = Math.max(width - 40, 280);
  return (
    <ScrollView
      horizontal
      bounces={false}
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
    >
      <ScrollView
        bounces={false}
        scrollEnabled={selectedLines.length > REVIEW_COMMENT_PREVIEW_MAX_LINES}
        nestedScrollEnabled
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={selectedLines.length > REVIEW_COMMENT_PREVIEW_MAX_LINES}
        style={{ height: previewHeight }}
      >
        <View style={{ minWidth: previewViewportWidth }}>
          {selectedLines.map((line) => {
            const lineNumber = getReviewUnifiedLineNumber(line);

            return (
              <View
                key={line.id}
                className={cn("flex-row items-start", changeTone(line.change))}
                style={{ height: codeSurface.rowHeight }}
              >
                <ReviewChangeBar change={line.change} height={codeSurface.rowHeight} />
                <Text className="w-9 py-1 pr-1 text-right text-2xs font-mono text-foreground-muted">
                  {lineNumber ?? ""}
                </Text>
                <View className="min-w-0 flex-1 shrink-0 px-1 py-1">
                  <DiffTokenText
                    fallback={line.content}
                    tokens={highlightedLinesById[line.id] ?? null}
                    change={line.change}
                    fontSize={codeSurface.fontSize}
                    lineHeight={codeSurface.rowHeight}
                  />
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </ScrollView>
  );
}
