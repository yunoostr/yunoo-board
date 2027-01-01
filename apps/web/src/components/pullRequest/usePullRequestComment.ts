import { useAtomCommand } from "~/state/use-atom-command";
import type { EnvironmentId, PullRequestDetailView, PullRequestRef } from "@yunoo/contracts";
import { msg } from "gt-react";
import { useEffect, useState, type RefObject } from "react";

import { m } from "~/i18n/messages";

import { useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { pullRequestEnvironment } from "~/state/pullRequests";

import { toastManager } from "../ui/toast";
import { usePullRequestReviewStore } from "./pullRequestReviewStore";
import { pullRequestReviewKey } from "./pullRequestReviewKey";
import { useInlineActionConfirm } from "./useInlineActionConfirm";

export interface PullRequestCommentInput {
  environmentId: EnvironmentId;
  /** False while the form stays mounted but hidden; dictation is cancelled then. */
  active: boolean;
  reference: PullRequestRef;
  detail: PullRequestDetailView;
  actionPending: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onCommentAction: (
    body: string,
    action: "close" | "reopen",
  ) => Promise<{ readonly commentPosted: boolean }>;
  onCommented: () => void;
  onClose?: (() => void) | undefined;
}

/** A comment on the whole pull request: its draft, its sending, and what can be done along with it. */
export function usePullRequestComment({
  environmentId,
  active,
  reference,
  detail,
  actionPending,
  textareaRef,
  onCommentAction,
  onCommented,
  onClose,
}: PullRequestCommentInput) {
  const reviewKey = pullRequestReviewKey(reference);
  // Kept outside the form, which unmounts when the user leaves the pull request.
  const body = usePullRequestReviewStore((store) => store.commentBodies[reviewKey] ?? "");
  const setCommentBody = usePullRequestReviewStore((store) => store.setCommentBody);
  const clearCommentBody = usePullRequestReviewStore((store) => store.clearCommentBody);
  const setBody = (next: string) => setCommentBody(reviewKey, next);
  const [submitting, setSubmitting] = useState<"comment" | "close" | "reopen" | null>(null);
  const locked = submitting !== null || actionPending;
  const speech = useTextFieldSpeech({
    environmentId,
    projectId: reference.projectId,
    ownerKey: JSON.stringify(["pr-comment", environmentId, reference]),
    text: body,
    textareaRef,
    onTextChange: setBody,
    disabled: !active || locked,
  });
  const { cancel } = speech;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- discards a recording when the hidden form can no longer be submitted
  useEffect(() => {
    if (!active) cancel();
  }, [active, cancel]);
  const postComment = useAtomCommand(pullRequestEnvironment.comment, {
    reportFailure: false,
  });
  const inlineConfirm = useInlineActionConfirm(reviewKey);
  const followUpAction =
    detail.state === "open" &&
    detail.capabilities.actions.includes("close") &&
    detail.viewerPermissions.actions.includes("close")
      ? ("close" as const)
      : detail.state === "closed" &&
          detail.capabilities.actions.includes("reopen") &&
          detail.viewerPermissions.actions.includes("reopen")
        ? ("reopen" as const)
        : null;

  const submit = async (action: "comment" | "close" | "reopen", text: string) => {
    const trimmed = text.trim();
    if (trimmed.length === 0 || submitting !== null || actionPending) return;
    setSubmitting(action);
    if (action !== "comment") {
      const result = await onCommentAction(trimmed, action);
      if (result.commentPosted) {
        clearCommentBody(reviewKey, text);
        onClose?.();
      }
      setSubmitting(null);
      return;
    }
    const result = await postComment({
      environmentId,
      input: {
        ...reference,
        body: trimmed,
      },
    });
    if (result._tag === "Failure") {
      setSubmitting(null);
      toastManager.add({ type: "error", title: m(msg("Could not post the comment")) });
      return;
    }
    clearCommentBody(reviewKey, text);
    setSubmitting(null);
    onClose?.();
    onCommented();
  };
  const submitAfterDictation = (action: "comment" | "close" | "reopen") =>
    speech.submitAfterDictation((text) => void submit(action, text));
  const submitDisabled =
    speech.preparing || (body.trim().length === 0 && !speech.blocksSubmission) || locked;

  return {
    body,
    setBody,
    speech,
    locked,
    submitting,
    submitDisabled,
    followUpAction,
    inlineConfirm,
    submit: submitAfterDictation,
  };
}
