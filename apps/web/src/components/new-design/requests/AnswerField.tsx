import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { type Ref, useImperativeHandle, useRef, useState } from "react";

import { TextFieldSpeechControls, useTextFieldSpeech } from "~/speech/useTextFieldSpeech";

export interface AnswerFieldHandle {
  readonly focus: () => void;
}

/**
 * An answer in the owner's own words. Enter sends it, Shift and Enter start a line. `onSend`
 * resolves true once it is sent; otherwise what was typed stays.
 */
export function AnswerField({
  environmentId,
  ownerKey,
  placeholder,
  initialText = "",
  disabled,
  ref,
  onSend,
  onTextChange,
}: {
  readonly environmentId: EnvironmentId;
  /** What a dictation belongs to: it never lands in the field of another request. */
  readonly ownerKey: string;
  readonly placeholder: string;
  /** What a failed send left, or what was typed before. */
  readonly initialText?: string | undefined;
  readonly disabled: boolean;
  readonly ref?: Ref<AnswerFieldHandle>;
  readonly onSend: (text: string) => Promise<boolean>;
  readonly onTextChange?: ((text: string) => void) | undefined;
}) {
  const gt = useGT();
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initialText);
  const change = (next: string) => {
    setText(next);
    onTextChange?.(next);
  };
  const speech = useTextFieldSpeech({
    environmentId,
    ownerKey,
    text,
    textareaRef: field,
    onTextChange: change,
    disabled,
  });
  useImperativeHandle(ref, () => ({ focus: () => field.current?.focus() }), []);
  const trimmed = text.trim();
  const send = async () => {
    if (trimmed === "" || disabled) return;
    if (await onSend(trimmed)) setText("");
  };
  return (
    <div className="mt-2 flex min-h-12 flex-wrap items-end gap-1 rounded-nd-panel border border-nd-line-input bg-nd-raised py-1.75 ps-4 pe-1.75 focus-within:border-nd-line-selected">
      <textarea
        ref={field}
        rows={1}
        value={text}
        disabled={disabled}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(event) => change(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!event.repeat) void send();
        }}
        className="field-sizing-content max-h-40 min-h-8 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm leading-5 text-nd-text outline-none placeholder:text-nd-text-muted disabled:opacity-60"
      />
      <TextFieldSpeechControls speech={speech} disabled={disabled} />
      <button
        type="button"
        aria-label={gt`Send your answer`}
        disabled={disabled || trimmed === ""}
        onClick={() => void send()}
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-nd-row bg-nd-control text-nd-text outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-50 [&_svg]:size-4"
      >
        <ArrowUpIcon aria-hidden />
      </button>
    </div>
  );
}
