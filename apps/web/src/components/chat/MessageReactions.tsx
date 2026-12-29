import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type { MessageId, MessageReactionKind } from "@yunoo/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { SmilePlusIcon } from "lucide-react";
import { use, useState, type ReactElement } from "react";

import { cn } from "~/lib/utils";
import {
  setMessageReaction,
  useMessageReactions,
  type ShownMessageReactions,
} from "~/state/messageReactions";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { stackedThreadToast } from "../ui/toastHelpers";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

/** In the order the picker offers them, which a message's own reactions keep. */
const REACTIONS: ReadonlyArray<{
  readonly kind: MessageReactionKind;
  readonly emoji: string;
  readonly label: string;
}> = [
  { kind: "thumbs_up", emoji: "👍", label: msg("Thumbs up") },
  { kind: "heart", emoji: "❤️", label: msg("Heart") },
  { kind: "party", emoji: "🎉", label: msg("Party") },
  { kind: "laugh", emoji: "😂", label: msg("Laugh") },
  { kind: "thinking", emoji: "🤔", label: msg("Thinking") },
];

const NO_KINDS: ReadonlySet<MessageReactionKind> = new Set();

type ReactableRow = Extract<TimelineRow, { kind: "message" | "assistant-meta" }>;

interface ReactionTarget {
  readonly messageId: MessageId;
  readonly projectedItem: ReactableRow["projectedItem"];
}

/** `offered` is false where this device, server or thread takes no reaction to the message. */
function useReactionTarget({ messageId, projectedItem }: ReactionTarget) {
  const { threadRef, canReact } = use(TimelineRowCtx);
  // A fork shows its parent's messages; the server holds their reactions in the parent.
  const inherited =
    projectedItem !== undefined &&
    (projectedItem.visibility !== "local" || projectedItem.sourceThreadId !== threadRef?.threadId);
  return {
    threadRef,
    offered: canReact && threadRef !== null && !inherited,
    // Until the server has the message, the control holds its place without working.
    sent: projectedItem !== undefined,
    reactions: useMessageReactions(threadRef, messageId),
  };
}

function useReactionsLabel(shown: ShownMessageReactions["shown"]) {
  const gt = useGT();
  const m = useMessages();
  const names = REACTIONS.flatMap(({ kind, label }) => (shown.has(kind) ? [m(label)] : []));
  return gt`Reactions: ${{ names: names.join(", ") }}`;
}

function ReactionPicker({
  messageId,
  own,
  trigger,
}: {
  messageId: MessageId;
  own: ShownMessageReactions["own"];
  trigger: ReactElement;
}) {
  const { threadRef } = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const pick = async (kind: MessageReactionKind) => {
    setOpen(false);
    if (threadRef === null) return;
    const result = await setMessageReaction(threadRef, messageId, kind, !own.has(kind));
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not change the reaction`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
      }),
    );
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        render={<PopoverTrigger render={trigger} />}
        label={own.size > 0 ? gt`Change your reactions` : gt`React to this message`}
      />
      <PopoverPopup
        align="start"
        alignOffset={-6}
        padding="none"
        variant="pill"
        aria-label={gt`React to this message`}
        // A mouse leaves the message's actions free to hide again.
        finalFocus={(closeType) => closeType === "keyboard"}
      >
        <div className="flex gap-0.5 p-1">
          {REACTIONS.map(({ kind, emoji, label }) => (
            <button
              key={kind}
              type="button"
              aria-pressed={own.has(kind)}
              aria-label={m(label)}
              onClick={() => void pick(kind)}
              className="flex size-8 cursor-pointer items-center justify-center rounded-full text-lg leading-none outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-accent pointer-coarse:size-10 pointer-coarse:text-xl"
            >
              {emoji}
            </button>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function ReactionEmojis({ shown }: { shown: ShownMessageReactions["shown"] }) {
  return (
    <span aria-hidden className="-mx-1 flex gap-0.5">
      {REACTIONS.flatMap(({ kind, emoji }) =>
        shown.has(kind)
          ? [
              <span key={kind} className="w-4 text-center text-xs leading-none">
                {emoji}
              </span>,
            ]
          : [],
      )}
    </span>
  );
}

/** The button that opens the five reactions: a face, or the reactions the message has. */
function ReactionControl({
  messageId,
  target,
  className,
}: {
  messageId: MessageId;
  target: ReturnType<typeof useReactionTarget>;
  className?: string | undefined;
}) {
  const gt = useGT();
  const { shown, own } = target.reactions;
  const label = useReactionsLabel(shown);
  const reacted = shown.size > 0;
  if (!target.offered) {
    return (
      <span
        role="img"
        aria-label={label}
        className={cn(
          "inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full border border-border/60 bg-background px-2 shadow-sm sm:h-6",
          className,
        )}
      >
        <ReactionEmojis shown={shown} />
      </span>
    );
  }
  return (
    <ReactionPicker
      messageId={messageId}
      own={own}
      trigger={
        <Button
          type="button"
          size="xs"
          variant={reacted ? "floating" : "ghost-muted"}
          disabled={!target.sent}
          aria-label={reacted ? label : gt`React to this message`}
          // As wide with one reaction as without, so the actions beside it stay put.
          className={cn("min-w-7", className)}
        >
          {reacted ? <ReactionEmojis shown={shown} /> : <SmilePlusIcon className="size-3" />}
        </Button>
      }
    />
  );
}

/** Opens the five reactions from a message's actions. */
export function MessageReactionButton(props: ReactionTarget) {
  const target = useReactionTarget(props);
  return target.offered ? (
    <ReactionControl
      messageId={props.messageId}
      target={{ ...target, reactions: { ...target.reactions, shown: NO_KINDS } }}
    />
  ) : null;
}

/** The reactions on a message, over the corner of its bubble so they take no room of their own. */
export function MessageReactionPill({
  className,
  ...props
}: ReactionTarget & { className?: string }) {
  const target = useReactionTarget(props);
  return target.reactions.shown.size === 0 ? null : (
    <ReactionControl messageId={props.messageId} target={target} className={className} />
  );
}

/**
 * The first place of a reply's actions: the button, then the reactions once there are some. Those
 * stay in view while the other actions hide.
 */
export function ReplyReactions({
  hiddenClassName,
  ...props
}: ReactionTarget & { hiddenClassName: string }) {
  const target = useReactionTarget(props);
  const reacted = target.reactions.shown.size > 0;
  return reacted || target.offered ? (
    <span className={cn("flex", !reacted && hiddenClassName)}>
      <ReactionControl messageId={props.messageId} target={target} />
    </span>
  ) : null;
}
