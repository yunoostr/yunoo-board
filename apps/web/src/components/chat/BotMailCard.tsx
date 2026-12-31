import { botMailIdFromThreadMessage, type BotMessage } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { use, type ReactNode } from "react";

import { useBotMail, useEnvironmentBots } from "../../state/bots";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { m } from "../../i18n/messages";
import { BotMoodFace } from "../bots/BotFace";
import { Badge } from "../ui/badge";
import { BetweenBotsCard } from "../new-design/requests/BetweenBotsCard";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BotMailBody } from "./BotMailBody";
import { MessageAuthorHeading } from "./TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";
import { useNewComposerLayout } from "./useNewComposerLayout";

/** The card of the bot mail a thread message carries; null when the message is anything else. */
export function useBotMailOfMessage(
  row: Extract<TimelineRow, { kind: "message" }>,
): BotMessage | null {
  const mailId = botMailIdFromThreadMessage(row.message.id);
  const messages = useBotMail(use(TimelineRowCtx).activeThreadEnvironmentId);
  return mailId === null ? null : (messages.find((message) => message.id === mailId) ?? null);
}

export function BotMailCard({ message }: { readonly message: BotMessage }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const environmentId = ctx.activeThreadEnvironmentId;
  const { entries } = useEnvironmentBots();
  const sender = entries.find(
    (entry) => entry.environmentId === environmentId && entry.bot.id === message.fromBotId,
  )?.bot;
  const senderName = sender?.name ?? message.fromBotId;
  const newLayout = useNewComposerLayout();
  const reader = entries.find(
    (entry) => entry.environmentId === environmentId && entry.bot.id === message.toBotId,
  )?.bot;
  const time = (
    <SharedTooltipTrigger
      render={<p className="ms-auto text-muted-foreground text-xs tabular-nums" />}
      label={formatChatTimestampTooltip(message.createdAt, ctx.timestampFormat, m)}
    >
      {formatDayAwareTimestamp(message.createdAt, ctx.timestampFormat, undefined, undefined, m)}
    </SharedTooltipTrigger>
  );
  if (
    newLayout &&
    reader !== undefined &&
    message.type === "question" &&
    message.status !== "answered"
  ) {
    return (
      <div className="w-full min-w-0 pb-4">
        <BetweenBotsCard
          environmentId={environmentId}
          threadRef={ctx.threadRef}
          from={sender ?? null}
          fromName={senderName}
          to={reader}
          askedAt={message.createdAt}
          time={time}
          title={message.subject}
        >
          <BotMailBody message={message} senderName={senderName} view={ctx} />
        </BetweenBotsCard>
      </div>
    );
  }
  const typeLabel: Record<BotMessage["type"], ReactNode> = {
    question: gt({ context: "kind of a message between bots" })`Question`,
    handoff: gt({ context: "kind of a message between bots" })`Handoff`,
    reply: gt({ context: "kind of a message between bots" })`Reply`,
  };
  return (
    <section
      className="flex min-w-0 max-w-[80%] flex-col gap-2 rounded-xl border bg-card p-3 text-sm"
      data-bot-mail-card=""
    >
      <MessageAuthorHeading>{senderName}</MessageAuthorHeading>
      <div className="flex items-center gap-2">
        {sender === undefined ? null : (
          <BotMoodFace environmentId={environmentId} bot={sender} size={24} />
        )}
        <span className="font-medium">{senderName}</span>
        <Badge variant="outline" size="sm">
          {typeLabel[message.type]}
        </Badge>
        {time}
      </div>
      <p className="font-medium">{message.subject}</p>
      <BotMailBody message={message} senderName={senderName} view={ctx} />
    </section>
  );
}
