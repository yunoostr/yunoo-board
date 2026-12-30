import type { MessageId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { ReplyIcon } from "lucide-react";
import { use } from "react";

import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "@yunoo/client-runtime/message-reply";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

export function ReplyButton({
  label,
  disabled = false,
  onReply,
}: {
  label: string;
  disabled?: boolean;
  onReply: () => void;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          disabled={disabled}
          onClick={onReply}
          aria-label={label}
        />
      }
      label={label}
    >
      <ReplyIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

/** Quotes one of your own messages in the composer. `text` is what it says, as plain words. */
export function OwnMessageReplyButton({
  messageId,
  projectedItem,
  text,
}: {
  messageId: MessageId;
  projectedItem: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  text: string;
}) {
  const { threadRef, canOperateThread, canReplyToOwnMessages, onReplyToResponse } =
    use(TimelineRowCtx);
  const gt = useGT();
  if (!threadRef || !canOperateThread || !canReplyToOwnMessages || !onReplyToResponse) return null;
  return (
    <ReplyButton
      label={gt`Reply to this message`}
      // Until the server has the message, the button holds its place without working.
      disabled={projectedItem === undefined}
      onReply={() => {
        const opening = captureAssistantMessageOpening(null, text);
        if (!opening || projectedItem === undefined) return;
        onReplyToResponse(
          responseContextRecord({
            citation: { version: 1, ...threadRef, messageId, ...opening },
            itemId: projectedItem.sourceItemId,
            role: "user",
            subagents: [],
          }),
        );
      }}
    />
  );
}
