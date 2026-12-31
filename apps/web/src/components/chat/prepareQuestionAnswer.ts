import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import type {
  EnvironmentId,
  ProviderUserInputAnswers,
  RuntimeRequestId,
  ThreadId,
  UserInputAttachments,
} from "@yunoo/contracts";
import { msg } from "gt-react";

import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { m } from "../../i18n/messages";
import {
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
} from "../../lib/attachmentUploadQueue";
import { answerContextRecords, projectPendingUserInputAnswer } from "../../pendingUserInput";
import { usePendingUserInputAnswers } from "../../questionAnswers";
import {
  questionAttachmentDraftId,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import { composerDraftContentChanged } from "./composerSend.logic";

export type PreparedQuestionAnswer =
  | {
      readonly answers: ProviderUserInputAnswers;
      readonly attachmentsByQuestionId?: UserInputAttachments;
    }
  /** Why it can't leave yet; null while a file is still being prepared. */
  | { readonly problem: string | null };

/**
 * An answer as the server takes it: the text without its chips, and the files once uploaded. It is
 * held back when what the person sees changed meanwhile.
 */
export async function prepareQuestionAnswer(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: RuntimeRequestId;
  readonly questions: ReadonlyArray<{ readonly id: string }>;
  readonly answers: ProviderUserInputAnswers;
  /** The draft that holds the comments and annotations an answer may refer to. */
  readonly threadDraftTarget: ComposerThreadTarget;
}): Promise<PreparedQuestionAnswer> {
  const { environmentId, threadId, requestId } = input;
  const draftOf = (target: ComposerThreadTarget) =>
    useComposerDraftStore.getState().getComposerDraft(target);
  const isPreparing = (target: string) =>
    (useQuestionAttachmentPreparation.getState().counts[target] ?? 0) > 0;
  const changed = {
    problem: m(msg("Answer changed while preparing attachments. Review it and send again.")),
  };
  const answerKey = userInputDraftKey(environmentId, threadId, requestId);
  const typed = usePendingUserInputAnswers.getState()[answerKey];
  const threadDraft = draftOf(input.threadDraftTarget);
  const drafts = input.questions.map(({ id }) => {
    const target = questionAttachmentDraftId(environmentId, threadId, requestId, id);
    return { id, target, draft: draftOf(target) };
  });
  const answers: Record<string, unknown> = { ...input.answers };
  const attachmentsByQuestionId: Record<string, UserInputAttachments[string]> = {};
  for (const { id, target, draft } of drafts) {
    if (isPreparing(target)) return { problem: null };
    // A skipped optional question has no entry and must not gain an undefined one.
    if (Object.hasOwn(answers, id)) {
      answers[id] = projectPendingUserInputAnswer(
        answers[id],
        answerContextRecords(draft, threadDraft),
      );
    }
    const attachments = draft ? [...draft.images, ...draft.files] : [];
    if (attachments.length === 0) continue;
    await refreshExpiredAttachmentUploads({
      environmentId,
      images: attachments,
      draftTarget: target,
    });
    if (composerDraftContentChanged(draft, draftOf(target))) return changed;
    const uploaded = getUploadedAttachments({ environmentId, images: attachments });
    if (!uploaded) {
      return {
        problem: m(msg("Wait for attachments to finish uploading, or remove failed uploads.")),
      };
    }
    attachmentsByQuestionId[id] = uploaded as UserInputAttachments[string];
  }
  if (
    usePendingUserInputAnswers.getState()[answerKey] !== typed ||
    drafts.some(
      ({ target, draft }) =>
        isPreparing(target) || composerDraftContentChanged(draft, draftOf(target)),
    )
  ) {
    return changed;
  }
  return {
    answers,
    ...(Object.keys(attachmentsByQuestionId).length > 0 ? { attachmentsByQuestionId } : {}),
  };
}
