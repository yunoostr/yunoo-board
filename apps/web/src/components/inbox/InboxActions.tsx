import { T } from "gt-react";
import { createContext, type ReactNode, useContext, useState } from "react";

import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Textarea } from "../ui/textarea";
import { useInboxShortcut } from "./useInboxShortcut";

const Y_GUARD_MS = 400;

/** On while the item's server is away: its buttons are disabled, and `Y` and `R` do nothing. */
export const InboxActionsHeld = createContext(false);

export interface InboxAction {
  label: string;
  onPress: () => void;
}

/**
 * The one row of buttons of an inbox item: the recommended answer (`Y`), Reply (`R`) and Stop.
 * Reply swaps the row for a field; `onReply` resolves true once the text is sent.
 */
export function InboxActions(props: {
  /** The recommended answer. Absent, there is no main button and no `Y`. */
  primary: InboxAction | null;
  /** A second button after the main one. */
  secondary?: InboxAction | null;
  /** Stop, or Deny: a quiet button. */
  stop?: InboxAction | null;
  /** Other buttons, after the rest of the row. */
  extra?: ReactNode;
  reply?: {
    placeholder: string;
    /** What a failed send left in the field; the field opens with it. */
    restored?: string | undefined;
    onSend: (text: string) => Promise<boolean>;
  } | null;
  disabled: boolean;
  error: string | null;
  /** All that the answer is about, when it can change while the item is open: `Y` then waits again. */
  shown?: string;
  /** Off, `Y` and `R` do nothing: the row sits on a page that is not the inbox. */
  shortcuts?: boolean;
}) {
  const { primary, reply, disabled } = props;
  const restored = reply?.restored ?? "";
  const [replying, setReplying] = useState(restored !== "");
  const [text, setText] = useState(restored);
  const held = useContext(InboxActionsHeld);
  const canAct = !disabled && !held && !replying;
  const shortcuts = props.shortcuts !== false;
  // A second press of Y meant for the last item must not accept this one unread.
  const { shown } = props;
  const [opened, setOpened] = useState(() => ({ shown, at: Date.now() }));
  if (opened.shown !== shown) setOpened(() => ({ shown, at: Date.now() }));
  useInboxShortcut("y", () => {
    if (shortcuts && canAct && Date.now() - opened.at >= Y_GUARD_MS) primary?.onPress();
  });
  useInboxShortcut("r", () => {
    if (shortcuts && canAct && reply) setReplying(true);
  });

  const trimmed = text.trim();
  const send = async () => {
    if (reply === null || reply === undefined || trimmed === "" || disabled || held) return;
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

  if (replying && reply) {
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
        {primary ? (
          <Button disabled={disabled} aria-keyshortcuts="Y" onClick={primary.onPress}>
            {primary.label}
            <span
              aria-hidden
              className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-primary-foreground/20 px-1 text-xs"
            >
              Y
            </span>
          </Button>
        ) : null}
        {props.secondary ? (
          <Button variant="outline" disabled={disabled} onClick={props.secondary.onPress}>
            {props.secondary.label}
          </Button>
        ) : null}
        {reply ? (
          <Button
            variant="outline"
            disabled={disabled}
            aria-keyshortcuts="R"
            onClick={() => setReplying(true)}
          >
            <T>Reply</T>
            <Kbd aria-hidden>R</Kbd>
          </Button>
        ) : null}
        {props.stop ? (
          <Button variant="ghost" disabled={disabled} onClick={props.stop.onPress}>
            {props.stop.label}
          </Button>
        ) : null}
        {props.extra}
      </div>
      {error}
    </div>
  );
}
