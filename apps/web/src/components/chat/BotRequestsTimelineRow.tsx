import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { Bot } from "@yunoo/contracts";
import { plainBotText } from "@yunoo/client-runtime/state/botMailLine";
import { storedMailView } from "@yunoo/client-runtime/state/botMailRows";
import {
  type AskedBot,
  askedBot,
  botRequestsLabel,
} from "@yunoo/client-runtime/state/botRequestRows";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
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
  const label = botRequestsLabel(asked, useLocale(), useMessages());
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
  const name = asked.name ?? gt`a bot`;
  if (reply !== null) {
    return (
      <ReceivedMailLine
        view={storedMailView(reply, bots)}
        anchorKey={anchorKey}
        asked={{
          id: asked.requestId,
          by: asked.askedBy,
          byBotId: asked.askedById,
          text: asked.text,
        }}
      />
    );
  }
  if (message === undefined) {
    return <p className={LINE_CLASS_NAME}>{gt`I asked ${{ names: name }}`}</p>;
  }
  const unanswered = outcome === "unanswered";
  const said = <bdi>{asked.text}</bdi>;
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
          <p>{gt`Written by ${{ from: asked.askedBy }} to ${{ to: name }}`}</p>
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
              askerName={asked.askedBy}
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
