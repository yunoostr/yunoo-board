import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import { botMailIdFromThreadMessage, type BotMessage } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { use, type ReactNode } from "react";

import { useProject } from "../../state/entities";
import { useBotMail, useEnvironmentBots } from "../../state/bots";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { m } from "../../i18n/messages";
import { BotMoodFace } from "../bots/BotFace";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import ChatMarkdown from "../ChatMarkdown";
import { Badge } from "../ui/badge";
import { InlineButton } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

/** The card of the bot mail a thread message carries; null when the message is anything else. */
export function useBotMailOfMessage(
  row: Extract<TimelineRow, { kind: "message" }>,
): BotMessage | null {
  const mailId = botMailIdFromThreadMessage(row.message.id);
  const messages = useBotMail(use(TimelineRowCtx).activeThreadEnvironmentId);
  return mailId === null ? null : (messages.find((message) => message.id === mailId) ?? null);
}

function MailProjectLink({ message }: { readonly message: BotMessage }) {
  const ctx = use(TimelineRowCtx);
  const project = useProject(
    message.links.projectId === undefined
      ? null
      : scopeProjectRef(ctx.activeThreadEnvironmentId, message.links.projectId),
  );
  return project === null ? null : (
    <Badge variant="secondary" size="default">
      {project.title}
    </Badge>
  );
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
  const typeLabel: Record<BotMessage["type"], ReactNode> = {
    question: gt({ context: "kind of a message between bots" })`Question`,
    handoff: gt({ context: "kind of a message between bots" })`Handoff`,
    reply: gt({ context: "kind of a message between bots" })`Reply`,
  };
  const { pullRequestUrl, threadId } = message.links;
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
        <SharedTooltipTrigger
          render={<p className="ms-auto text-muted-foreground text-xs tabular-nums" />}
          label={formatChatTimestampTooltip(message.createdAt, ctx.timestampFormat, m)}
        >
          {formatDayAwareTimestamp(message.createdAt, ctx.timestampFormat, undefined, undefined, m)}
        </SharedTooltipTrigger>
      </div>
      <p className="font-medium">{message.subject}</p>
      <div className="border-s-2 ps-3">
        <p className="mb-1 text-2xs text-muted-foreground">
          {gt`Written by ${{ name: senderName }}, not by you`}
        </p>
        <ChatMarkdown
          text={message.body}
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          lineBreaks
          skills={ctx.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onImageExpand={ctx.onImageExpand}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <InlineButton
          onClick={() => ctx.onOpenThread(message.fromThreadId, ctx.activeThreadEnvironmentId)}
          tone="muted"
        >
          {gt`Open ${{ name: senderName }}'s task`}
        </InlineButton>
        {threadId === undefined || threadId === message.fromThreadId ? null : (
          <InlineButton
            onClick={() => ctx.onOpenThread(threadId, ctx.activeThreadEnvironmentId)}
            tone="muted"
          >
            {gt`Open linked thread`}
          </InlineButton>
        )}
        {pullRequestUrl === undefined ? null : (
          <InlineButton
            onClick={(event) => ctx.openPullRequest(event, pullRequestUrl)}
            tone="muted"
          >
            <PullRequestGlyph.pullRequest className="size-3.5" aria-hidden />
            {gt`Pull request`}
          </InlineButton>
        )}
        <MailProjectLink message={message} />
      </div>
    </section>
  );
}
