import { unansweredMessagesFrom } from "@yunoo/client-runtime/state/botMail";
import type { ScopedThreadRef } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { useBotMail, useEnvironmentBots } from "../../state/bots";
import { BotFace } from "../bots/BotFace";

/** Whether this thread wrote to a bot that has not answered yet. */
export function useThreadWaitsOnBots(threadRef: ScopedThreadRef | null): boolean {
  const messages = useBotMail(threadRef?.environmentId ?? null);
  return threadRef !== null && unansweredMessagesFrom(messages, threadRef.threadId).length > 0;
}

/** One line per bot this thread wrote to that has not answered yet; gone once the reply arrives. */
export function BotMailWaiting({ threadRef }: { readonly threadRef: ScopedThreadRef | null }) {
  const gt = useGT();
  const environmentId = threadRef?.environmentId ?? null;
  const messages = useBotMail(environmentId);
  const { entries } = useEnvironmentBots();
  if (threadRef === null) return null;
  const waiting = unansweredMessagesFrom(messages, threadRef.threadId);
  if (waiting.length === 0) return null;
  return (
    <div className="mb-2 flex flex-col gap-1">
      {waiting.map((message) => {
        const recipient = entries.find(
          (entry) => entry.environmentId === environmentId && entry.bot.id === message.toBotId,
        )?.bot;
        const name = recipient?.name ?? message.toBotId;
        return (
          <p
            key={message.id}
            role="status"
            className="flex items-center gap-2 px-1 text-muted-foreground text-xs"
          >
            {recipient === undefined ? null : (
              <BotFace environmentId={environmentId} bot={recipient} size={16} />
            )}
            {gt`Waiting for ${{ name }}'s reply`}
          </p>
        );
      })}
    </div>
  );
}
