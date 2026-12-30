import { ArrowUpIcon } from "lucide-react";
import { useGT } from "gt-react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";

import { cn } from "~/lib/utils";
import { TextFieldSpeechControls, type TextFieldSpeech } from "~/speech/useTextFieldSpeech";
import {
  PullRequestMarkdownTextarea,
  type PullRequestCompletionScope,
} from "../../pullRequest/PullRequestMarkdownTextarea";
import { Spinner } from "../../ui/spinner";

/** A comment being written: one row that grows with its text. The caller keeps the draft. */
export function CommentField({
  textareaRef,
  value,
  onChange,
  onSubmit,
  speech,
  locked,
  sending,
  submitDisabled,
  label,
  submitLabel,
  placeholder,
  highlighted = false,
  options,
  completionScope,
}: {
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly speech: TextFieldSpeech;
  /** Nothing can be written: a comment is on its way, or this person may not comment. */
  readonly locked: boolean;
  readonly sending: boolean;
  readonly submitDisabled: boolean;
  readonly label: string;
  /** What the button does, when it is not to comment. */
  readonly submitLabel?: string;
  readonly placeholder: string;
  /** Marks a comment that only the team reads. */
  readonly highlighted?: boolean;
  /** Under the field, such as who can read the comment. */
  readonly options?: ReactNode;
  /** Completes people and references on a pull request, as its other fields do. */
  readonly completionScope?: PullRequestCompletionScope | null;
}) {
  const gt = useGT();
  const field = {
    ref: textareaRef,
    rows: 1,
    "aria-label": label,
    placeholder,
    value,
    disabled: locked,
    readOnly: speech.freezesEditor,
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (
        event.key === "Enter" &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) onSubmit();
      }
    },
  };
  return (
    <form
      tabIndex={-1}
      className="flex flex-col gap-1.5 outline-none"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div
        className={cn(
          "flex flex-wrap items-end gap-1.5 rounded-nd-item border border-nd-line-input bg-nd-raised p-1.75 text-base sm:text-nd-body focus-within:border-nd-line-selected",
          highlighted && "bg-warning-surface",
        )}
      >
        {completionScope === undefined ? (
          <textarea
            {...field}
            onChange={(event) => onChange(event.target.value)}
            className="field-sizing-content max-h-64 min-w-40 flex-1 resize-none bg-transparent px-2 py-1.5 text-base outline-none wrap-anywhere placeholder:text-nd-text-muted disabled:opacity-64 sm:text-nd-body"
          />
        ) : (
          <PullRequestMarkdownTextarea
            {...field}
            unstyled
            completionScope={completionScope}
            onValueChange={onChange}
            className="flex min-w-40 flex-1 [&_textarea]:resize-none"
          />
        )}
        <TextFieldSpeechControls speech={speech} disabled={locked} />
        <button
          type="submit"
          disabled={submitDisabled}
          aria-label={
            sending
              ? gt`Posting comment`
              : (submitLabel ?? gt({ context: "verb, posts the comment" })`Comment`)
          }
          className="flex size-8 shrink-0 items-center justify-center rounded-nd-row border border-nd-line-selected bg-nd-control text-nd-text outline-none enabled:cursor-pointer enabled:hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:text-nd-text-faint"
        >
          {sending ? (
            <Spinner size="sm" aria-hidden />
          ) : (
            <ArrowUpIcon aria-hidden className="size-4" />
          )}
        </button>
      </div>
      {options}
    </form>
  );
}
