import { clearSubject, plainBotText } from "@yunoo/client-runtime/state/botMailLine";
import type { BotMailView } from "@yunoo/client-runtime/state/botMailRows";
import { botMailThreadMessageId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { use, type ReactNode } from "react";

import { useBotMail, useBotsOf } from "../../state/bots";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { m } from "../../i18n/messages";
import { BotMoodFace } from "../bots/BotFace";
import { Badge } from "../ui/badge";
import { BetweenBotsCard } from "../new-design/requests/BetweenBotsCard";
import { useAnswerableInPlace } from "../new-design/requests/useAnswerInPlace";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BotMailBody } from "./BotMailBody";
import { MessageAuthorHeading } from "./TimelineRowParts";
import { TimelineRowCtx } from "./timelineRowContext";
import { useNewComposerLayout } from "./useNewComposerLayout";

/**
 * A question from another bot in full, while it waits for an answer and as long as the reader who saw
 * it wait stays. It is the one place that draws it, with a way for the person to answer it first.
 */
export function BotQuestionCard({
  view,
  answer,
}: {
  readonly view: BotMailView;
  /** Whether the answer is still to come; `unsure` where the mail that would tell can't be read. */
  readonly answer: "waiting" | "unsure" | "answered";
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const environmentId = ctx.activeThreadEnvironmentId;
  const { bots } = useBotsOf(environmentId);
  const sender = bots.find((bot) => bot.id === view.senderBotId);
  const senderName = plainBotText(view.senderName);
  const newLayout = useNewComposerLayout();
  const answerable = useAnswerableInPlace(environmentId);
  const question = useBotMail(environmentId).find((message) => message.id === view.id);
  const reader = bots.find((bot) => bot.id === ctx.botId);
  const time = (
    <SharedTooltipTrigger
      render={<p className="ms-auto text-muted-foreground text-xs tabular-nums" />}
      label={formatChatTimestampTooltip(view.createdAt, ctx.timestampFormat, m)}
    >
      {formatDayAwareTimestamp(view.createdAt, ctx.timestampFormat, undefined, undefined, m)}
    </SharedTooltipTrigger>
  );
  if (newLayout && reader !== undefined) {
    return (
      <div className="w-full min-w-0 pb-4">
        <BetweenBotsCard
          environmentId={environmentId}
          threadRef={ctx.threadRef}
          from={sender ?? null}
          fromName={senderName}
          to={reader}
          answer={answer}
          answerable={answerable(question) ? view.id : null}
          askedAt={view.createdAt}
          onToggle={() => ctx.onToggleWorkEntry(botMailThreadMessageId(view.id))}
          time={time}
          title={clearSubject(view.subject)}
        >
          <BotMailBody message={view} senderName={senderName} view={ctx} />
        </BetweenBotsCard>
      </div>
    );
  }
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
        {time}
      </div>
      <p className="font-medium">{clearSubject(view.subject)}</p>
      <BotMailBody message={view} senderName={senderName} view={ctx} />
    </section>
  );
}
