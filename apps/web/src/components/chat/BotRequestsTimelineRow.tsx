import type { OpenBotRequest } from "@yunoo/client-runtime/state/botRequestAtoms";
import {
  isEndedWithoutReply,
  type Bot,
  type BotId,
  type BotMessage,
  type ThreadId,
} from "@yunoo/contracts";
import { isGivenUp, isStillWaiting, replyToRequest } from "@yunoo/client-runtime/state/botRequests";
import type { SentBotMail } from "@yunoo/shared/toolOutput";
import { part, plural, useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { use, useId, useState } from "react";

import { cn } from "~/lib/utils";
import { useBotMail, useBotsOf } from "../../state/bots";
import { useBotRequests } from "../../state/botRequests";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { BotFace } from "../bots/BotFace";
import { InlineButton } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { BotFaces, uniqueBots } from "./BotFaces";
import { BotMailBody } from "./BotMailBody";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

const NAMED_BOTS = 3;

/** One request of the line, from what the conversation, the mail and the bots still know of it. */
interface AskedBot {
  readonly requestId: string;
  readonly botId: BotId | null;
  readonly bot: Bot | undefined;
  readonly name: string | null;
  readonly reply: BotMessage | null;
  readonly taskId: ThreadId | null;
  /** `unknown`: the mail no longer has the request, and no reply to it. */
  readonly outcome: "answered" | "unanswered" | "waiting" | "unknown";
  /** The person went on without its reply, while it still works. */
  readonly givenUp: boolean;
}

function askedBot(
  { messageId, to }: SentBotMail,
  requests: ReadonlyArray<OpenBotRequest>,
  mail: ReadonlyArray<BotMessage>,
  bots: ReadonlyArray<Bot>,
): AskedBot {
  const request = requests.find(({ message }) => message.id === messageId);
  const reply = request ? request.reply : replyToRequest(mail, messageId);
  const botId = request?.message.toBotId ?? reply?.fromBotId ?? null;
  const bot = bots.find((candidate) => candidate.id === botId);
  return {
    requestId: messageId,
    botId,
    bot,
    name: bot?.name ?? to ?? botId,
    reply,
    taskId: request?.message.toThreadId ?? reply?.fromThreadId ?? null,
    outcome:
      request !== undefined
        ? request.outcome === "waiting" && !isStillWaiting(request)
          ? "unanswered"
          : request.outcome
        : reply === null
          ? "unknown"
          : isEndedWithoutReply(reply)
            ? "unanswered"
            : "answered",
    givenUp:
      request !== undefined &&
      isGivenUp(request) &&
      request.task?.kind !== "stopped" &&
      request.task?.kind !== "closed",
  };
}

/**
 * Whom the agent asked, where the request left. Once no reply is expected any more, it says who
 * answered; it opens to the full replies, and keeps its height whatever it says.
 */
export function BotRequestsTimelineRow({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "bot-requests" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const contentId = useId();
  const environmentId = ctx.activeThreadEnvironmentId;
  const [expanded, setExpanded] = useState(() =>
    ctx.workGroupViewState.expandedEntries.has(row.id),
  );
  const requests = useBotRequests(ctx.threadRef);
  const mail = useBotMail(ctx.threadRef === null ? null : environmentId);
  const { bots } = useBotsOf(ctx.threadRef === null ? null : environmentId);
  const asked = row.requests.map((sent) => askedBot(sent, requests, mail, bots));
  const label = useRequestsLabel(asked);
  const settled = asked.every(({ outcome }) => outcome === "answered" || outcome === "unanswered");
  const toRead = asked.filter(({ outcome }) => outcome === "answered" || outcome === "unanswered");
  const content = (
    <>
      {settled ? (
        <BotFaces
          environmentId={environmentId}
          faces={uniqueBots(
            asked.flatMap(({ botId, outcome }) =>
              botId === null ? [] : [{ id: botId, faded: outcome === "unanswered" }],
            ),
          )}
          bots={bots}
        />
      ) : null}
      <span className="min-w-0 truncate">{label}</span>
    </>
  );
  const lineClassName =
    "flex min-h-7 max-w-full items-center gap-2 rounded-md px-1 text-start text-muted-foreground text-sm";
  if (toRead.length === 0) return <p className={lineClassName}>{content}</p>;
  const toggle = () => {
    ctx.onToggleWorkEntry(row.id);
    if (expanded) ctx.workGroupViewState.expandedEntries.delete(row.id);
    else ctx.workGroupViewState.expandedEntries.add(row.id);
    setExpanded(!expanded);
  };
  return (
    <div data-bot-requests>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={contentId}
        data-scroll-anchor-ignore
        onClick={toggle}
        className={cn(
          lineClassName,
          "cursor-pointer transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        )}
      >
        {content}
        <ChevronRightIcon
          aria-hidden
          className={cn("size-3.5 shrink-0", expanded && "rotate-90")}
        />
      </button>
      <ul id={contentId} hidden={!expanded} className="flex flex-col gap-4 px-1 pt-3 pb-1">
        {expanded
          ? toRead.map((entry) => <AskedBotReply key={entry.requestId} asked={entry} />)
          : null}
      </ul>
    </div>
  );
}

function AskedBotReply({ asked }: { readonly asked: AskedBot }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const environmentId = ctx.activeThreadEnvironmentId;
  const { bot, reply, taskId } = asked;
  const name = asked.name ?? gt`A bot`;
  return (
    <li className="flex gap-3 text-sm" data-bot-reply="">
      {bot === undefined ? null : (
        <BotFace
          environmentId={environmentId}
          bot={bot}
          size={28}
          state={asked.outcome === "unanswered" && !asked.givenUp ? "error" : "idle"}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="flex items-baseline gap-2">
          <span className="font-medium">{name}</span>
          {reply === null ? null : (
            <SharedTooltipTrigger
              render={<span className="text-muted-foreground text-xs tabular-nums" />}
              label={formatChatTimestampTooltip(reply.createdAt, ctx.timestampFormat, m)}
            >
              {formatDayAwareTimestamp(
                reply.createdAt,
                ctx.timestampFormat,
                undefined,
                undefined,
                m,
              )}
            </SharedTooltipTrigger>
          )}
        </p>
        {reply !== null ? (
          <BotMailBody message={reply} senderName={name} view={ctx} />
        ) : (
          <>
            <p className="text-muted-foreground">
              {asked.givenUp
                ? gt`I went on without this reply. If it comes late, it will show here`
                : asked.outcome === "unanswered"
                  ? gt`Its task ended without a reply`
                  : gt`The text of this reply is no longer available`}
            </p>
            {taskId === null ? null : (
              <InlineButton
                tone="muted"
                className="self-start"
                onClick={() => ctx.onOpenThread(taskId, environmentId)}
              >
                {gt`Open ${{ name }}'s task`}
              </InlineButton>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function useRequestsLabel(asked: ReadonlyArray<AskedBot>): string {
  const gt = useGT();
  const locale = useLocale();
  const namesOf = (among: ReadonlyArray<AskedBot>) => [
    ...new Set(among.map(({ name }) => name ?? gt`a bot`)),
  ];
  const nameList = (names: ReadonlyArray<string>) =>
    new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
  const all = namesOf(asked);
  const answered = asked.filter(({ outcome }) => outcome === "answered");
  const unanswered = asked.filter(({ outcome }) => outcome === "unanswered");
  if (answered.length + unanswered.length < asked.length) {
    return all.length > NAMED_BOTS
      ? gt`I asked ${{ count: all.length }} bots`
      : gt`I asked ${{ names: nameList(all) }}`;
  }
  if (unanswered.length === 0) {
    return all.length > NAMED_BOTS
      ? gt`${{ count: all.length }} bots replied`
      : gt`${plural(
          { count: all.length },
          {
            one: part`${{ names: nameList(all) }} replied`,
            other: part`${{ names: nameList(all) }} replied`,
          },
        )}`;
  }
  if (answered.length === 0) {
    return all.length > NAMED_BOTS
      ? gt`${{ count: all.length }} bots did not reply`
      : gt`${plural(
          { count: all.length },
          {
            one: part`${{ names: nameList(all) }} did not reply`,
            other: part`${{ names: nameList(all) }} did not reply`,
          },
        )}`;
  }
  // The same bot can have answered one request and not another: names would then contradict.
  const replied = namesOf(answered);
  const silent = namesOf(unanswered);
  return all.length > NAMED_BOTS || replied.some((name) => silent.includes(name))
    ? gt`${{ answered: answered.length }} of ${{ count: asked.length }} requests got a reply`
    : gt`${plural(
        { count: replied.length },
        {
          one: part`${{ names: nameList(replied) }} replied, not ${{ silent: nameList(silent) }}`,
          other: part`${{ names: nameList(replied) }} replied, not ${{ silent: nameList(silent) }}`,
        },
      )}`;
}
