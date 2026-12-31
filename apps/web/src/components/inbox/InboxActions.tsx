import { T } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

/**
 * The row of buttons under a plan: the recommended answer, and Reply, which swaps the row for a
 * field. `reply.onSend` resolves true once the text is sent.
 */
export function InboxActions(props: {
  primary: { label: string; onPress: () => void };
  reply: {
    placeholder: string;
    /** What a failed send left in the field; the field opens with it. */
    restored?: string | undefined;
    onSend: (text: string) => Promise<boolean>;
  };
  disabled: boolean;
  error: string | null;
}) {
  const { primary, reply, disabled } = props;
  const restored = reply.restored ?? "";
  const [replying, setReplying] = useState(restored !== "");
  const [text, setText] = useState(restored);

  const trimmed = text.trim();
  const send = async () => {
    if (trimmed === "" || disabled) return;
    if (await reply.onSend(trimmed)) setText("");
  };
  const cancel = () => {
    setReplying(false);
    setText("");
  };

  const error =
    props.error === null ? null : (
      <p role="alert" className="text-sm text-destructive">
        {props.error}
      </p>
    );

  if (replying) {
    return (
      <div className="flex flex-col gap-2">
        <Textarea
          autoFocus
          aria-label={reply.placeholder}
          placeholder={reply.placeholder}
          value={text}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              if (!disabled) cancel();
            } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void send();
            }
          }}
        />
        {error}
        <div className="flex flex-wrap gap-2">
          <Button disabled={disabled || trimmed === ""} onClick={() => void send()}>
            <T>Send</T>
          </Button>
          <Button variant="outline" disabled={disabled} onClick={cancel}>
            <T>Cancel</T>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={disabled} onClick={primary.onPress}>
          {primary.label}
        </Button>
        <Button variant="outline" disabled={disabled} onClick={() => setReplying(true)}>
          <T>Reply</T>
        </Button>
      </div>
      {error}
    </div>
  );
}
