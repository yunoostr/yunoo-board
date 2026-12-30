import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { SendIcon } from "lucide-react";
import { T, useGT, select } from "gt-react";

import { TextFieldSpeechControls } from "~/speech/useTextFieldSpeech";

import { Button } from "../ui/button";
import { PullRequestGlyph } from "./pullRequestIcons";
import {
  PullRequestMarkdownTextarea,
  pullRequestCompletionScope,
} from "./PullRequestMarkdownTextarea";
import { usePullRequestComment, type PullRequestCommentInput } from "./usePullRequestComment";

import { changeRequestTermKind } from "./changeRequestTerm";

export function PullRequestCommentForm(props: PullRequestCommentInput) {
  const { environmentId, reference, detail, textareaRef } = props;
  const gt = useGT();
  const {
    body,
    setBody,
    speech,
    locked,
    submitting,
    submitDisabled,
    followUpAction,
    inlineConfirm,
    submit: submitAfterDictation,
  } = usePullRequestComment(props);

  return (
    <div className="space-y-2">
      <PullRequestMarkdownTextarea
        ref={textareaRef}
        completionScope={pullRequestCompletionScope(detail, environmentId, reference)}
        // Lock while posting because success clears the draft.
        disabled={locked}
        readOnly={speech.freezesEditor}
        value={body}
        rows={3}
        placeholder={gt`Leave a comment`}
        aria-label={gt`Comment on this ${select(
          { term: changeRequestTermKind(sourceControlClients.get(detail.provider).changeRequest) },
          {
            mr: "merge request",
            cr: "change request",
            other: "pull request",
          },
        )}`}
        onValueChange={setBody}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (
            event.key === "Enter" &&
            (event.metaKey || event.ctrlKey) &&
            !event.shiftKey &&
            !event.altKey
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) submitAfterDictation("comment");
          }
        }}
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <TextFieldSpeechControls speech={speech} disabled={locked} />
        {followUpAction === null ? null : (
          <Button
            size="xs"
            variant={followUpAction === "close" ? "destructive-outline" : "outline"}
            disabled={submitDisabled}
            {...(followUpAction === "close"
              ? inlineConfirm.props("close", () => submitAfterDictation("close"))
              : { onClick: () => submitAfterDictation("reopen") })}
          >
            {followUpAction === "close" ? (
              <PullRequestGlyph.closed className="size-3.5" />
            ) : (
              <PullRequestGlyph.reopen className="size-3.5" />
            )}
            {followUpAction === "close" ? (
              // The longest label holds the width, so the confirming click lands on the button.
              <span className="inline-grid">
                <span aria-hidden className="invisible col-start-1 row-start-1">
                  <T>Close with comment</T>
                </span>
                <span className="col-start-1 row-start-1">
                  {submitting === "close"
                    ? gt`Closing...`
                    : inlineConfirm.isArmed("close")
                      ? gt`Confirm close?`
                      : gt`Close with comment`}
                </span>
              </span>
            ) : submitting === "reopen" ? (
              gt`Reopening...`
            ) : (
              gt`Reopen with comment`
            )}
          </Button>
        )}
        <Button
          size="xs"
          variant="outline"
          disabled={submitDisabled}
          onClick={() => submitAfterDictation("comment")}
        >
          <SendIcon className="size-3.5" />
          {submitting === "comment"
            ? gt`Posting...`
            : gt({ context: "verb, submit button" })`Comment`}
        </Button>
      </div>
    </div>
  );
}
