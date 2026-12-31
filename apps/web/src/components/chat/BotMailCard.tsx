import { plainBotText } from "@yunoo/client-runtime/state/botMailLine";
import type { BotMailView } from "@yunoo/client-runtime/state/botMailRows";
import { useGT } from "gt-react";
import { use, type ReactNode } from "react";

import { useBotsOf } from "../../state/bots";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { m } from "../../i18n/messages";
import { BotMoodFace } from "../bots/BotFace";
import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BotMailBody } from "./BotMailBody";
import { MessageAuthorHeading } from "./TimelineRowParts";
import { TimelineRowCtx } from "./timelineRowContext";

/**
 * A question from another bot in full, while it waits for an answer and as long as the reader who saw
 * it wait stays. It is the one place that draws it: a way to answer from the conversation belongs
 * here.
 */
export function BotQuestionCard({ view }: { readonly view: BotMailView }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const environmentId = ctx.activeThreadEnvironmentId;
  const { bots } = useBotsOf(environmentId);
  const sender = bots.find((bot) => bot.id === view.senderBotId);
  const senderName = plainBotText(view.senderName);
  const typeLabel: Record<BotMailView["type"], ReactNode> = {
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
          {typeLabel[view.type]}
        </Badge>
        <SharedTooltipTrigger
          render={<p className="ms-auto text-muted-foreground text-xs tabular-nums" />}
          label={formatChatTimestampTooltip(view.createdAt, ctx.timestampFormat, m)}
        >
          {formatDayAwareTimestamp(view.createdAt, ctx.timestampFormat, undefined, undefined, m)}
        </SharedTooltipTrigger>
      </div>
      <p className="font-medium">{view.subject}</p>
      <BotMailBody message={view} senderName={senderName} view={ctx} />
    </section>
  );
}
