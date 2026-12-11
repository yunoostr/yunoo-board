import { unansweredMessagesFrom } from "@yunoo/client-runtime/state/botMail";
import type { ThreadId } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { usePrimaryBotMail, usePrimaryBots } from "../../state/bots";
import { BotAvatar } from "../bots/BotAvatar";

/** One line per bot this thread wrote to that has not answered yet; gone once the reply arrives. */
export function BotMailWaiting({ threadId }: { readonly threadId: ThreadId | null }) {
  const gt = useGT();
  const { messages } = usePrimaryBotMail();
  const { environmentId, bots } = usePrimaryBots();
  if (threadId === null) return null;
  const waiting = unansweredMessagesFrom(messages, threadId);
  if (waiting.length === 0) return null;
  return (
    <div className="mb-2 flex flex-col gap-1">
      {waiting.map((message) => {
        const recipient = bots.find((bot) => bot.id === message.toBotId);
        const name = recipient?.name ?? message.toBotId;
        return (
          <p
            key={message.id}
            role="status"
            className="flex items-center gap-2 px-1 text-muted-foreground text-xs"
          >
            {recipient === undefined ? null : (
              <BotAvatar
                environmentId={environmentId}
                bot={recipient}
                className="size-4 bg-muted"
              />
            )}
            {gt`Waiting for ${{ name }}'s reply`}
          </p>
        );
      })}
    </div>
  );
}
