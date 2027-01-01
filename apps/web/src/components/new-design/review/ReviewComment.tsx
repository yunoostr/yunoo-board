import type { EnvironmentId, PullRequestRef } from "@yunoo/contracts";
import { msg, useGT } from "gt-react";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { create } from "zustand";

import { m } from "~/i18n/messages";
import { useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  pullRequestCompletionScope,
  type PullRequestCompletionScope,
} from "../../pullRequest/PullRequestMarkdownTextarea";
import { usePullRequestReviewStore } from "../../pullRequest/pullRequestReviewStore";
import { pullRequestReviewKey } from "../../pullRequest/pullRequestReviewKey";
import {
  usePullRequestComment,
  type PullRequestCommentInput,
} from "../../pullRequest/usePullRequestComment";
import { Button } from "../../ui/button";
import { toastManager } from "../../ui/toast";
import { CommentField } from "../ticket/CommentField";

/** Under the Summary and the Timeline: one field for both, so what is written follows the reader. */
export function ReviewComment(props: Omit<PullRequestCommentInput, "textareaRef" | "onClose">) {
  const gt = useGT();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const comment = usePullRequestComment({ ...props, textareaRef });
  const { followUpAction, inlineConfirm, submitting } = comment;
  return (
    <div className="shrink-0 border-t border-nd-line px-4 py-3">
      <div className="mx-auto max-w-4xl">
        <CommentField
          textareaRef={textareaRef}
          value={comment.body}
          onChange={comment.setBody}
          onSubmit={() => comment.submit("comment")}
          speech={comment.speech}
          locked={comment.locked}
          sending={submitting === "comment"}
          submitDisabled={comment.submitDisabled}
          label={gt({ context: "noun, field of an issue" })`Comment`}
          placeholder={gt`Write a comment`}
          completionScope={pullRequestCompletionScope(
            props.detail,
            props.environmentId,
            props.reference,
          )}
          options={
            followUpAction === null || comment.body.trim() === "" ? null : (
              <div className="flex justify-end">
                <Button
                  size="xs"
                  variant={followUpAction === "close" ? "destructive-outline" : "outline"}
                  disabled={comment.submitDisabled}
                  {...(followUpAction === "close"
                    ? inlineConfirm.props("close", () => comment.submit("close"))
                    : { onClick: () => comment.submit("reopen") })}
                >
                  {followUpAction === "close"
                    ? submitting === "close"
                      ? gt`Closing...`
                      : inlineConfirm.isArmed("close")
                        ? gt`Confirm close?`
                        : gt`Close with comment`
                    : submitting === "reopen"
                      ? gt`Reopening...`
                      : gt`Reopen with comment`}
                </Button>
              </div>
            )
          }
        />
      </div>
    </div>
  );
}

/** The answers on their way, by draft. A remark that folds and opens again must not send twice. */
const useSendingReplies = create<{ readonly keys: ReadonlySet<string> }>(() => ({
  keys: new Set(),
}));
const setSendingReply = (key: string, sending: boolean) =>
  useSendingReplies.setState(({ keys }) => {
    const next = new Set(keys);
    if (sending) next.add(key);
    else next.delete(key);
    return { keys: next };
  });

/** Where the unsent answer to a remark is kept, beside the pull request's own comment. */
function replyDraftKey(reference: PullRequestRef, threadId: string): string {
  return `${pullRequestReviewKey(reference)}:reply:${threadId}`;
}

/** What can be done about a remark, and the answer to it once asked for. */
export function RemarkActions({
  children,
  reply,
}: {
  readonly children: ReactNode;
  /** Null where the host takes no answer. */
  readonly reply: Omit<ComponentProps<typeof RemarkReply>, "takesFocus"> | null;
}) {
  const gt = useGT();
  const [opened, setOpened] = useState<"found" | "asked" | null>(() =>
    reply !== null &&
    (usePullRequestReviewStore.getState().commentBodies[
      replyDraftKey(reply.reference, reply.threadId)
    ] ?? "") !== ""
      ? "found"
      : null,
  );
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 empty:hidden">
        {reply === null ? null : (
          <Button
            size="xs"
            variant="outline"
            aria-expanded={opened !== null}
            onClick={() => setOpened(opened === null ? "asked" : null)}
          >
            {gt({ context: "verb, answer a remark" })`Reply`}
          </Button>
        )}
        {children}
      </div>
      {reply === null || opened === null ? null : (
        <RemarkReply
          {...reply}
          takesFocus={opened === "asked"}
          onSent={() => {
            setOpened(null);
            reply.onSent();
          }}
        />
      )}
    </>
  );
}

/** An answer to one remark. Its draft outlives the card, like the comment's. */
function RemarkReply({
  environmentId,
  reference,
  threadId,
  takesFocus,
  completionScope,
  onSent,
}: {
  readonly environmentId: EnvironmentId;
  readonly reference: PullRequestRef;
  readonly threadId: string;
  /** Opened by the person, rather than found with a draft in it. */
  readonly takesFocus: boolean;
  readonly completionScope: PullRequestCompletionScope | null;
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const key = replyDraftKey(reference, threadId);
  const body = usePullRequestReviewStore((store) => store.commentBodies[key] ?? "");
  const setCommentBody = usePullRequestReviewStore((store) => store.setCommentBody);
  const clearCommentBody = usePullRequestReviewStore((store) => store.clearCommentBody);
  const replyToThread = useAtomCommand(pullRequestEnvironment.replyToThread, {
    reportFailure: false,
  });
  const sending = useSendingReplies((store) => store.keys.has(key));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the field appears under the button that asked for it, and typing goes there
  useEffect(() => {
    if (takesFocus) textareaRef.current?.focus();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once, as the field opens
  }, []);
  const speech = useTextFieldSpeech({
    environmentId,
    projectId: reference.projectId,
    ownerKey: JSON.stringify(["pr-reply", environmentId, key]),
    text: body,
    textareaRef,
    onTextChange: (text) => setCommentBody(key, text),
    disabled: sending,
  });
  const send = async (text: string) => {
    const trimmed = text.trim();
    if (trimmed === "" || useSendingReplies.getState().keys.has(key)) return;
    setSendingReply(key, true);
    const result = await replyToThread({
      environmentId,
      input: { ...reference, threadId, body: trimmed },
    });
    setSendingReply(key, false);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: m(msg("Reply could not be posted")) });
      return;
    }
    clearCommentBody(key, text);
    onSent();
  };
  return (
    <CommentField
      textareaRef={textareaRef}
      value={body}
      onChange={(text) => setCommentBody(key, text)}
      onSubmit={() => speech.submitAfterDictation((text) => void send(text))}
      speech={speech}
      locked={sending}
      sending={sending}
      submitDisabled={
        speech.preparing || (body.trim() === "" && !speech.blocksSubmission) || sending
      }
      label={gt({ context: "noun, answer to a remark" })`Reply`}
      submitLabel={gt({ context: "verb, answer a remark" })`Reply`}
      placeholder={gt`Write a reply`}
      completionScope={completionScope}
    />
  );
}
