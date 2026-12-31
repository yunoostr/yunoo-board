import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { OpenBotRequest } from "@yunoo/client-runtime/state/botRequestAtoms";
import {
  isEndedWithoutReply,
  type Bot,
  type BotId,
  type BotMessage,
  type ThreadId,
} from "@yunoo/contracts";
import {
  botMailEssential,
  clearSubject,
  plainBotText,
} from "@yunoo/client-runtime/state/botMailLine";
import { storedMailView } from "@yunoo/client-runtime/state/botMailRows";
import { isGivenUp, isStillWaiting, replyToRequest } from "@yunoo/client-runtime/state/botRequests";
import type { SentBotMail } from "@yunoo/shared/toolOutput";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import { use } from "react";

import { useBotMail, useBotsOf } from "../../state/bots";
import { useBotRequests } from "../../state/botRequests";
import ChatMarkdown from "../ChatMarkdown";
import { AnswerInPlace } from "../new-design/requests/AnswerInPlace";
import { useAnswerableInPlace } from "../new-design/requests/useAnswerInPlace";
import { InlineButton } from "../ui/button";
import { BotFaces, uniqueBots } from "./BotFaces";
import { KeepsFocus, MailDisclosure, MailFace, MailPanel, ReceivedMailLine } from "./BotMailLine";
import { MESSAGE_HEADING_LEVEL } from "./TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

const NAMED_BOTS = 3;

/** One request of the line, from what the conversation, the mail and the bots still know of it. */
interface AskedBot {
  readonly requestId: string;
  /** Undefined once an answered request left the mail. */
  readonly message: BotMessage | undefined;
  readonly botId: BotId | null;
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
    message: request?.message,
    botId,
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
 * Whom the agent asked, where the request left. A bot asked alone has a line that says what for,
 * then what it replied. Bots asked together share one that opens to theirs, and keeps its height
 * whatever it says.
 */
export function BotRequestsTimelineRow({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "bot-requests" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const environmentId = ctx.activeThreadEnvironmentId;
  const requests = useBotRequests(ctx.threadRef);
  const mail = useBotMail(ctx.threadRef === null ? null : environmentId);
  const { bots } = useBotsOf(ctx.threadRef === null ? null : environmentId);
  const asked = row.requests.map((sent) => askedBot(sent, requests, mail, bots));
  const label = useRequestsLabel(asked);
  const answerable = useAnswerableInPlace(environmentId);
  const [only, ...others] = asked;
  if (only !== undefined && others.length === 0) {
    return <AskedBotLine asked={only} bots={bots} anchorKey={row.id} />;
  }
  const settled = asked.every(({ outcome }) => outcome === "answered" || outcome === "unanswered");
  // A question the person may answer opens too, before its reply.
  const toRead = asked.filter(
    ({ message, outcome }) =>
      outcome === "answered" || outcome === "unanswered" || answerable(message),
  );
  if (toRead.length === 0) return <p className={LINE_CLASS_NAME}>{label}</p>;
  return (
    <MailDisclosure
      ids={[row.id]}
      anchorKey={row.id}
      faces={
        settled ? (
          <BotFaces
            environmentId={environmentId}
            faces={uniqueBots(
              asked.flatMap(({ botId, outcome }) =>
                botId === null ? [] : [{ id: botId, faded: outcome === "unanswered" }],
              ),
            )}
            bots={bots}
          />
        ) : null
      }
      label={label}
      at={null}
    >
      <ul className="ms-3 mb-1.5 flex flex-col border-s ps-3">
        {toRead.map((entry) => (
          <li key={entry.requestId}>
            <AskedBotLine asked={entry} bots={bots} anchorKey={row.id} />
          </li>
        ))}
      </ul>
    </MailDisclosure>
  );
}

const LINE_CLASS_NAME =
  "flex min-h-7 max-w-full items-center gap-2 rounded-md px-1 text-start text-muted-foreground text-sm";

type AskedBotLineProps = Parameters<typeof AskedBotLineContent>[0];

/** One bot that was asked: what for while it works, then what it replied. */
const AskedBotLine = (props: AskedBotLineProps) => (
  <KeepsFocus shown={props.asked.reply?.id ?? ""}>
    <AskedBotLineContent {...props} />
  </KeepsFocus>
);

function AskedBotLineContent({
  asked,
  bots,
  anchorKey,
}: {
  readonly asked: AskedBot;
  readonly bots: ReadonlyArray<Bot>;
  readonly anchorKey: string;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const environmentId = ctx.activeThreadEnvironmentId;
  const answerable = useAnswerableInPlace(environmentId);
  const { message, reply, taskId, outcome } = asked;
  const name = plainBotText(asked.name ?? gt`a bot`);
  const subject = clearSubject((message ?? reply)?.subject ?? "");
  const askedText = message === undefined ? subject : botMailEssential(message);
  const askerId = message?.fromBotId ?? reply?.toBotId;
  const asker = bots.find((bot) => bot.id === askerId)?.name ?? askerId ?? "";
  if (reply !== null) {
    return (
      <ReceivedMailLine
        view={storedMailView(reply, bots)}
        anchorKey={anchorKey}
        asked={{
          id: asked.requestId,
          by: plainBotText(asker),
          byBotId: askerId ?? null,
          text: askedText,
        }}
      />
    );
  }
  if (message === undefined) {
    return <p className={LINE_CLASS_NAME}>{gt`I asked ${{ names: name }}`}</p>;
  }
  const unanswered = outcome === "unanswered";
  const said = <bdi>{askedText}</bdi>;
  const who = <bdi>{name}</bdi>;
  return (
    <MailDisclosure
      ids={[`bot-mail-line:${asked.requestId}`]}
      anchorKey={anchorKey}
      faces={<MailFace botId={asked.botId} threadId={taskId} />}
      label={
        unanswered ? (
          <T>
            <span className="font-medium">
              <Var>{who}</Var>
            </span>{" "}
            did not reply: <Var>{said}</Var>
          </T>
        ) : (
          <T>
            I asked{" "}
            <span className="font-medium">
              <Var>{who}</Var>
            </span>
            : <Var>{said}</Var>
          </T>
        )
      }
      at={message.createdAt}
    >
      <MailPanel>
        {unanswered ? (
          <p className="text-muted-foreground">
            {asked.givenUp
              ? gt`I went on without this reply. If it comes late, it will show here`
              : gt`Its task ended without a reply`}
          </p>
        ) : null}
        <div className="text-muted-foreground text-xs">
          <p>{gt`Written by ${{ from: plainBotText(asker) }} to ${{ to: name }}`}</p>
          <p>
            {gt({
              context: "subject of a message between bots",
            })`Subject: ${{ subject: plainBotText(message.subject) }}`}
          </p>
        </div>
        <ChatMarkdown
          text={message.body}
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          lineBreaks
          skills={ctx.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onImageExpand={ctx.onImageExpand}
        />
        {taskId === null ? null : (
          <InlineButton
            tone="muted"
            className="self-start"
            onClick={() => ctx.onOpenThread(taskId, ctx.activeThreadEnvironmentId)}
          >
            {gt`Open ${{ name }}'s task`}
          </InlineButton>
        )}
        {answerable(message) ? (
          <div className="@container max-w-160 overflow-hidden rounded-nd-panel border border-nd-line bg-nd-panel text-nd-body leading-5 text-nd-text">
            <AnswerInPlace
              environmentId={environmentId}
              questionId={message.id}
              taskRef={taskId === null ? null : scopeThreadRef(environmentId, taskId)}
              askedAt={message.createdAt}
              askerName={plainBotText(asker)}
              to={bots.find((bot) => bot.id === asked.botId) ?? null}
              toName={name}
              underFace={false}
              onToggle={() => ctx.onToggleWorkEntry(anchorKey)}
            />
          </div>
        ) : null}
      </MailPanel>
    </MailDisclosure>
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
  // The owner's answer is not the bot's: no name can carry it.
  if (answered.some(({ reply }) => reply?.fromOwner)) {
    return gt`${plural(
      { count: answered.length },
      {
        one: part`${{ count: answered.length }} of ${{ total: asked.length }} replies`,
        other: part`${{ count: answered.length }} of ${{ total: asked.length }} replies`,
      },
    )}`;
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
