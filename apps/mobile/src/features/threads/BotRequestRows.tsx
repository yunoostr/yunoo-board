import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { plainBotText } from "@yunoo/client-runtime/state/botMailLine";
import { botMailLineText, storedMailView } from "@yunoo/client-runtime/state/botMailRows";
import {
  type AskedBot,
  askedBot,
  botRequestsLabel,
} from "@yunoo/client-runtime/state/botRequestRows";
import { T, useGT, useLocale, useMessages, Var } from "gt-react-native";
import { type ComponentRef, useRef } from "react";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { AnswerInPlace, type FieldRow } from "../../new-design/requests/AnswerInPlace";
import { useAnswerableInPlace } from "../../new-design/requests/useAnswerInPlace";
import { useHeldChange } from "../../new-design/requests/useHeldChange";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useBotMail, useBotRequests } from "../../state/bot-requests";
import type { BotRequestsRow } from "./bot-request-feed";
import { RowLink } from "./BotMailText";
import {
  type BotMailFeedView,
  botMailLineId,
  MAIL_GROUP_INSET,
  MAIL_TEXT_INSET,
  MailDisclosure,
  MailFace,
  MailLine,
  MailLines,
  MailName,
  MailPanel,
} from "./BotMailRows";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

const MAX_FACES = 3;

/**
 * Whom the agent asked, where the request left. A bot asked alone has a line that says what for,
 * then what it replied. Bots asked together share one that opens to theirs, and keeps its height
 * whatever it says.
 */
export function BotRequestsLine(props: {
  readonly feed: BotMailFeedView;
  readonly row: BotRequestsRow;
}) {
  const { feed, row } = props;
  const { environmentId } = feed;
  const requests = useBotRequests(feed.threadRef);
  const mail = useBotMail(environmentId);
  const bots = useEnvironmentBots(environmentId);
  const asked = row.requests.map((sent) => askedBot(sent, requests, mail, bots));
  const label = botRequestsLabel(asked, useLocale(), useMessages());
  const answerable = useAnswerableInPlace(environmentId);
  const rowRef = useRef<ComponentRef<typeof View>>(null);
  const fieldRow = { id: row.id, ref: rowRef };
  const [only, ...others] = asked;
  if (only !== undefined && others.length === 0) {
    return (
      <View ref={rowRef} collapsable={false}>
        <AskedBotLine
          feed={feed}
          row={row}
          fieldRow={fieldRow}
          asked={only}
          width={feed.contentWidth}
        />
      </View>
    );
  }
  const settled = asked.filter(({ outcome }) => outcome === "answered" || outcome === "unanswered");
  // A question the person may answer opens too, before its reply.
  const toRead = asked.filter(
    (one) => settled.includes(one) || (feed.inPlace !== null && answerable(one.message)),
  );
  if (toRead.length === 0) return <PlainLine>{label}</PlainLine>;
  const faces =
    settled.length === asked.length
      ? asked.filter(
          ({ botId }, index) =>
            botId !== null && asked.findIndex((other) => other.botId === botId) === index,
        )
      : [];
  return (
    <View ref={rowRef} collapsable={false}>
      <MailDisclosure
        feed={feed}
        toggle={{ ids: [row.id], anchorKey: row.id }}
        faces={
          faces.length === 0 ? null : (
            <View className="shrink-0 flex-row gap-0.5">
              {faces.slice(0, MAX_FACES).map(({ botId, taskId }) => (
                <MailFace
                  key={botId}
                  environmentId={environmentId}
                  botId={botId}
                  threadId={taskId}
                />
              ))}
            </View>
          )
        }
        label={label}
        spoken={label}
        at={null}
      >
        <MailLines>
          {toRead.map((entry) => (
            <AskedBotLine
              key={entry.requestId}
              feed={feed}
              row={row}
              fieldRow={fieldRow}
              asked={entry}
              width={feed.contentWidth - MAIL_GROUP_INSET}
            />
          ))}
        </MailLines>
      </MailDisclosure>
    </View>
  );
}

const PlainLine = ({ children }: { readonly children: string }) => (
  <View className="min-h-[44px] justify-center">
    <AppText className="text-sm text-foreground-muted">{children}</AppText>
  </View>
);

/**
 * One bot that was asked: what for while it works, then what it replied. Under a question that
 * waits, the person may answer first.
 */
function AskedBotLine(props: {
  readonly feed: BotMailFeedView;
  readonly row: BotRequestsRow;
  readonly fieldRow: FieldRow;
  readonly asked: AskedBot;
  readonly width: number;
}) {
  const { feed, row } = props;
  const asked = useHeldChange(props.asked, props.asked.reply?.id ?? "", () => {
    // Closed, the line keeps its height.
    if (feed.expanded[botMailLineId(props.asked.requestId)] === true) feed.onFold(row.id);
  });
  const { environmentId } = feed;
  const { message, reply, requestId, taskId, text } = asked;
  const gt = useGT();
  const m = useMessages();
  const bots = useEnvironmentBots(environmentId);
  const answerable = useAnswerableInPlace(environmentId);
  const openThread = useOpenLinkedThread();
  const name = asked.name ?? gt`a bot`;
  if (reply !== null) {
    return (
      <MailLine
        feed={feed}
        message={row.replies.get(reply.id) ?? null}
        view={storedMailView(reply, bots)}
        anchorKey={row.id}
        keepsApart={false}
        width={props.width}
        asked={{ id: requestId, by: asked.askedBy, byBotId: asked.askedById, text }}
      />
    );
  }
  if (message === undefined) return <PlainLine>{gt`I asked ${{ names: name }}`}</PlainLine>;
  const unanswered = asked.outcome === "unanswered";
  return (
    <MailDisclosure
      feed={feed}
      toggle={{ ids: [botMailLineId(requestId)], anchorKey: row.id }}
      faces={<MailFace environmentId={environmentId} botId={asked.botId} threadId={taskId} />}
      label={
        unanswered ? (
          <T>
            <Var>
              <MailName>{name}</MailName>
            </Var>{" "}
            did not reply: <Var>{text}</Var>
          </T>
        ) : (
          <T>
            I asked{" "}
            <Var>
              <MailName>{name}</MailName>
            </Var>
            : <Var>{text}</Var>
          </T>
        )
      }
      spoken={
        unanswered
          ? botMailLineText({ name, kind: "ended", text }, m)
          : gt`I asked ${{ name }}: ${{ text }}`
      }
      at={message.createdAt}
    >
      <MailPanel>
        <View className="gap-1 pt-1 pb-2">
          {unanswered ? (
            <AppText className="text-sm text-foreground-muted">
              {asked.givenUp
                ? gt`I went on without this reply. If it comes late, it will show here`
                : gt`Its task ended without a reply`}
            </AppText>
          ) : null}
          <AppText className="text-xs text-foreground-muted">
            {gt`Written by ${{ from: asked.askedBy }} to ${{ to: name }}`}
          </AppText>
          <AppText className="text-xs text-foreground-muted">
            {gt({
              context: "subject of a message between bots",
            })`Subject: ${{ subject: plainBotText(message.subject) }}`}
          </AppText>
        </View>
        {feed.renderBody(message.body, props.width - MAIL_TEXT_INSET)}
        {taskId === null ? null : (
          <RowLink
            label={gt`Open ${{ name }}'s task`}
            onPress={() => openThread(scopeThreadRef(environmentId, taskId))}
          />
        )}
        {feed.inPlace !== null && answerable(message) ? (
          <AnswerInPlace
            environmentId={environmentId}
            questionId={message.id}
            view={feed.inPlace}
            row={props.fieldRow}
            taskRef={taskId === null ? null : scopeThreadRef(environmentId, taskId)}
            askedAt={message.createdAt}
            askerName={asked.askedBy}
            to={bots.find((bot) => bot.id === asked.botId) ?? null}
            toName={name}
            inCard={false}
            onFold={feed.onFold}
          />
        ) : null}
      </MailPanel>
    </MailDisclosure>
  );
}
