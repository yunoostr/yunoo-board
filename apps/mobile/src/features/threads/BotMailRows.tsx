import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  type AskedQuestion,
  questionCardState,
  type QuestionEnd,
  questionEndText,
} from "@yunoo/client-runtime/state/answerInPlace";
import { clearSubject, plainBotText } from "@yunoo/client-runtime/state/botMailLine";
import {
  botMailGroupFaces,
  botMailGroupId,
  botMailGroupSenders,
  botMailLine,
  botMailLineText,
  type BotMailState,
  type BotMailView,
  botMailView,
} from "@yunoo/client-runtime/state/botMailRows";
import type { ThreadFeedMessage } from "@yunoo/client-runtime/work-log/thread-feed";
import type { BotId, EnvironmentId, MessageId, ScopedThreadRef, ThreadId } from "@yunoo/contracts";
import * as Haptics from "expo-haptics";
import { T, useGT, useLocale, useMessages, Var } from "gt-react-native";
import { type ComponentRef, type ReactNode, use, useEffect, useRef } from "react";
import { AccessibilityInfo, type ColorValue, Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { MessageTextPressContext } from "../../native/messageTextPress";
import { BetweenBotsCard } from "../../new-design/requests/BetweenBotsCard";
import type { InPlaceView } from "../../new-design/requests/AnswerInPlace";
import { useTitleInset } from "../../new-design/requests/ConversationCard";
import { UnsentText } from "../../new-design/requests/UnsentText";
import { useAnswerableInPlace, useQuestionEnd } from "../../new-design/requests/useAnswerInPlace";
import { useHeldChange } from "../../new-design/requests/useHeldChange";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useBotMail } from "../../state/bot-requests";
import { useQuietThreadShell } from "../../state/entities";
import type { ActionableMessage } from "./actionableMessage";
import type { BotMailGroupRow } from "./bot-mail-feed";
import { BotMailText } from "./BotMailText";
import { MessageActions, MessageReactionPill } from "./MessageActions";
import { ThreadDisclosureChevron } from "./thread-work-log";

const FACE = 18;
const CARD_FACE = 24;
const CARD_PADDING = 16;
/** The rule of what a line opened stands under the middle of its face, and its text under the name. */
const RULE = { marginLeft: FACE / 2, borderLeftWidth: 1 } as const;
export const MAIL_TEXT_INSET = FACE / 2 + 1 + FACE;
export const MAIL_GROUP_INSET = FACE / 2 + 1 + 12;

/** What the lines of bot mail need from the conversation they are in. */
export interface BotMailFeedView {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  /** The thread's own bot. */
  readonly botId: BotId | null;
  readonly newDesign: boolean;
  readonly contentWidth: number;
  readonly iconColor: ColorValue;
  readonly formatTime: (at: string) => string;
  /** The lines the reader opened, by the ids of `BotMailToggle`. */
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly onToggle: (toggle: BotMailToggle) => void;
  /** Tells that a question which waits for its answer was on screen. */
  readonly onSeeQuestion: (messageId: MessageId) => void;
  /** What an answer in place of a bot needs; null where the conversation takes none. */
  readonly inPlace: InPlaceView | null;
  /** Keeps what is read in place while a row changes height, also while the bot writes for `byHand`. */
  readonly onFold: (rowId: string, byHand?: boolean) => void;
  readonly renderBody: (text: string, width: number) => ReactNode;
}

export interface BotMailToggle {
  /** What the open state is kept under; opening writes the first, and any of them counts as open. */
  readonly ids: readonly [string, ...string[]];
  /** The row that holds the line, which stays in place as it opens. */
  readonly anchorKey: string;
  readonly open: boolean;
  /** The message to keep out of any group from now on. */
  readonly apart?: MessageId;
}

/** What the open line of a message is kept under. */
export const botMailLineId = (messageId: string) => `bot-mail-line:${messageId}`;
/** The same for a question the person answered: it folds, even if they had its text open. */
const answeredLineId = (messageId: string) => `${botMailLineId(messageId)}:answered`;

/** The face of a bot, by its id or by the thread it wrote from; a plain icon once it is gone. */
export function MailFace(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId | null;
  readonly threadId: ThreadId | null;
  readonly size?: number;
}) {
  const { environmentId, size = FACE, threadId } = props;
  const bots = useEnvironmentBots(environmentId);
  const shell = useQuietThreadShell(
    props.botId === null && threadId !== null ? scopeThreadRef(environmentId, threadId) : null,
  );
  const botId = props.botId ?? shell?.source.botId;
  const bot = bots.find((candidate) => candidate.id === botId);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      {bot === undefined ? (
        <SymbolView name="robot" size={size - 4} tintColorClassName="accent-icon-subtle" />
      ) : (
        <BotFace environmentId={environmentId} bot={bot} mood="idle" size={size} />
      )}
    </View>
  );
}

const SenderFace = ({
  feed,
  view,
  size,
}: {
  readonly feed: BotMailFeedView;
  readonly view: BotMailView;
  readonly size?: number;
}) => (
  <MailFace
    environmentId={feed.environmentId}
    botId={view.senderBotId}
    threadId={view.senderThreadId}
    {...(size === undefined ? {} : { size })}
  />
);

/** What a long press on a message from a bot offers: its copy, and reactions. */
function MailActions(props: {
  readonly message: ThreadFeedMessage;
  readonly view: BotMailView;
  readonly children: ReactNode;
}) {
  const { message, view } = props;
  const text = view.body.trim() === "" ? view.subject : view.body;
  const actionable: ActionableMessage = {
    messageId: message.id,
    projectedItem: message.projectedItem,
    // It stands where a reply does, and none of it is the person's own words.
    role: "assistant",
    words: () => plainBotText(text),
    takesReply: false,
    copy: async () => {
      if (!(await tryCopyTextWithHaptic(text))) throw new Error("The clipboard refused the text.");
    },
    more: {
      at: view.createdAt,
      text,
      quotable: false,
      readAloudId: null,
      forkTitle: null,
    },
  };
  return (
    <MessageActions
      message={actionable}
      footer={
        <View className="self-start">
          <MessageReactionPill message={actionable} />
        </View>
      }
    >
      {props.children}
    </MessageActions>
  );
}

/** One line that opens in place; its time is never cut. */
export function MailDisclosure(props: {
  readonly feed: Pick<BotMailFeedView, "expanded" | "formatTime" | "iconColor" | "onToggle">;
  readonly toggle: Omit<BotMailToggle, "open">;
  readonly faces: ReactNode;
  readonly label: ReactNode;
  /** How many lines the label may take; one by default. */
  readonly lines?: number;
  /** The whole line, for a screen reader. */
  readonly spoken: string;
  readonly at: string | null;
  readonly children: ReactNode;
}) {
  const { at, feed, toggle } = props;
  const open = toggle.ids.some((id) => feed.expanded[id] === true);
  const time = at === null ? null : feed.formatTime(at);
  const messagePress = use(MessageTextPressContext);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.spoken}
        accessibilityState={{ expanded: open }}
        {...(time === null ? {} : { accessibilityValue: { text: time } })}
        onLongPress={messagePress?.onLongPress}
        onPress={() => {
          void Haptics.selectionAsync();
          feed.onToggle({ ...toggle, open: !open });
        }}
        className="min-h-[44px] flex-row items-center gap-2.5 active:opacity-55"
      >
        {props.faces}
        <AppText
          numberOfLines={props.lines ?? 1}
          className={cn(
            "min-w-0 flex-1 text-sm",
            open ? "text-foreground" : "text-foreground-muted",
          )}
        >
          {props.label}
        </AppText>
        {time === null ? null : (
          <AppText className="shrink-0 text-xs tabular-nums text-foreground-muted">{time}</AppText>
        )}
        <ThreadDisclosureChevron
          expanded={open}
          collapsedDirection="down"
          size={12}
          tintColor={feed.iconColor}
        />
      </Pressable>
      {open ? props.children : null}
    </View>
  );
}

export const MailName = ({ children }: { readonly children: string }) => (
  <AppText className="font-yunoo-medium text-foreground">{children}</AppText>
);

function MailLabel({ view }: { readonly view: BotMailView }) {
  const line = botMailLine(view);
  const m = useMessages();
  const { kind, name, text } = line;
  switch (kind) {
    case "in-place":
      return botMailLineText(line, m);
    case "ended":
      return (
        <T>
          <Var>
            <MailName>{name}</MailName>
          </Var>{" "}
          did not reply: <Var>{text}</Var>
        </T>
      );
    case "question":
      return (
        <T>
          <Var>
            <MailName>{name}</MailName>
          </Var>{" "}
          asks: <Var>{text}</Var>
        </T>
      );
    case "handoff":
      return (
        <T>
          <Var>
            <MailName>{name}</MailName>
          </Var>{" "}
          hands over: <Var>{text}</Var>
        </T>
      );
    case "reply":
      return (
        <T>
          <Var>
            <MailName>{name}</MailName>
          </Var>{" "}
          replies: <Var>{text}</Var>
        </T>
      );
  }
}

/** How a question between two bots ended, for a line that shows the question or its answer. */
function useMailEnd(feed: BotMailFeedView, view: BotMailView, asked?: AskedQuestion) {
  const { botId, environmentId } = feed;
  const bots = useEnvironmentBots(environmentId);
  const name = bots.find(({ id }) => id === botId)?.name ?? null;
  return useQuestionEnd(environmentId, {
    view,
    asked,
    mail: useBotMail(environmentId),
    reader: { id: botId, name },
  });
}

function QuestionEndLabel({ end }: { readonly end: QuestionEnd }) {
  const { asker, replaced, text } = end;
  return end.by === "person" ? (
    <T>
      You answered{" "}
      <Var>
        <MailName>{asker}</MailName>
      </Var>{" "}
      in place of <Var>{replaced}</Var>: <Var>{text}</Var>
    </T>
  ) : (
    <T>
      <Var>
        <MailName>{replaced}</MailName>
      </Var>{" "}
      answered <Var>{asker}</Var> before you: <Var>{text}</Var>
    </T>
  );
}

/** A message received from another bot: who, what for and the essential, then the whole text. */
export function MailLine(props: {
  readonly feed: BotMailFeedView;
  /** The message of the thread it came in, for its menu; null for mail the thread does not show. */
  readonly message: ThreadFeedMessage | null;
  readonly view: BotMailView;
  readonly anchorKey: string;
  /** Set on a line of its own: no group closes over it once it was opened. */
  readonly keepsApart: boolean;
  readonly width: number;
  /** What this thread had asked, when the message answers it. */
  readonly asked?: AskedQuestion;
}) {
  const { asked, feed, message, view } = props;
  const gt = useGT();
  const m = useMessages();
  const { answered, unsent, forget } = useMailEnd(feed, view, asked);
  const line = botMailLineText(botMailLine(view), m);
  const lineId = asked?.id ?? message?.id ?? view.id;
  const width = props.width - MAIL_TEXT_INSET;
  const drawn = (
    <MailDisclosure
      feed={feed}
      toggle={{
        ids: [answered === null ? botMailLineId(lineId) : answeredLineId(lineId)],
        anchorKey: props.anchorKey,
        ...(props.keepsApart && message !== null ? { apart: message.id } : {}),
      }}
      faces={
        answered === null ? (
          <SenderFace feed={feed} view={view} />
        ) : (
          <MailFace
            environmentId={feed.environmentId}
            botId={answered.askerBotId}
            threadId={null}
          />
        )
      }
      label={answered === null ? <MailLabel view={view} /> : <QuestionEndLabel end={answered} />}
      // Two names stand before the words of the answer.
      lines={answered === null ? 1 : 2}
      spoken={
        answered === null ? gt`Message from a bot. ${{ line }}` : questionEndText(answered, m)
      }
      at={view.createdAt}
    >
      <MailPanel>
        {asked === undefined ? null : (
          <AppText className="pt-1 text-xs text-foreground-muted">
            {gt`${{ name: asked.by }} had asked: ${{ text: asked.text }}`}
          </AppText>
        )}
        <BotMailText
          links={view.links}
          senderName={plainBotText(view.senderName)}
          fromOwner={view.fromOwner === true}
          senderThreadId={view.senderThreadId}
          environmentId={feed.environmentId}
          subject={plainBotText(view.subject)}
        >
          {feed.renderBody(view.body, width)}
        </BotMailText>
        {answered === null || view.type !== "question" ? null : (
          <View className="mb-1 border-l-2 border-border pl-3">
            <AppText className="pb-1 text-xs text-foreground-muted">
              {answered.by === "person"
                ? gt`Your answer`
                : gt`Written by ${{ name: answered.replaced }}, not by you`}
            </AppText>
            {feed.renderBody(answered.body, width - 14)}
          </View>
        )}
      </MailPanel>
    </MailDisclosure>
  );
  return (
    <>
      {message === null ? (
        drawn
      ) : (
        <MailActions message={message} view={view}>
          {drawn}
        </MailActions>
      )}
      {unsent === null ? null : (
        <View style={{ paddingLeft: FACE + 10, paddingBottom: 8 }}>
          <UnsentText text={unsent} onErase={forget} />
        </View>
      )}
    </>
  );
}

/** What a line opens to, under a rule that starts at its bot's face. */
export const MailPanel = ({ children }: { readonly children: ReactNode }) => (
  <View className="mb-2 border-border" style={[RULE, { paddingLeft: FACE }]}>
    {children}
  </View>
);

/** The lines of a group, once it is open. */
export const MailLines = ({ children }: { readonly children: ReactNode }) => (
  <View className="mb-1.5 border-border pl-3" style={RULE}>
    {children}
  </View>
);

/**
 * A question from another bot in full, while it waits for an answer and as long as the reader who saw
 * it wait stays. It is the one place that draws it, with a way for the person to answer it first.
 */
function BotQuestionCard(props: {
  readonly feed: BotMailFeedView;
  readonly view: BotMailView;
  readonly answer: "waiting" | "unsure" | "answered";
  readonly rowId: string;
}) {
  const { feed, view } = props;
  const row = useRef<ComponentRef<typeof View>>(null);
  const answerable = useAnswerableInPlace(feed.environmentId);
  const question = useBotMail(feed.environmentId).find(({ id }) => id === view.id);
  const gt = useGT();
  const bots = useEnvironmentBots(feed.environmentId);
  const sender = bots.find(({ id }) => id === view.senderBotId) ?? null;
  const reader = bots.find(({ id }) => id === feed.botId);
  const cardInset = useTitleInset(sender !== null);
  const name = plainBotText(view.senderName);
  const time = feed.formatTime(view.createdAt);
  const title = clearSubject(view.subject);
  const text = (inset: number) => (
    <BotMailText
      links={view.links}
      senderName={name}
      fromOwner={false}
      senderThreadId={view.senderThreadId}
      environmentId={feed.environmentId}
    >
      {feed.renderBody(view.body, feed.contentWidth - inset - CARD_PADDING - 2 - 14)}
    </BotMailText>
  );
  if (feed.newDesign && reader !== undefined) {
    return (
      <View ref={row} collapsable={false}>
        <BetweenBotsCard
          environmentId={feed.environmentId}
          threadRef={feed.threadRef}
          from={sender}
          fromName={name}
          to={reader}
          answer={props.answer}
          answerable={
            feed.inPlace !== null && answerable(question)
              ? { id: view.id, view: feed.inPlace }
              : null
          }
          row={{ id: props.rowId, ref: row }}
          onFold={feed.onFold}
          askedAt={view.createdAt}
          time={time}
          title={title}
        >
          {text(cardInset)}
        </BetweenBotsCard>
      </View>
    );
  }
  return (
    <View
      className="mb-3.5 w-full gap-2 rounded-[21px] border border-border"
      style={{ padding: CARD_PADDING }}
    >
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={gt`Question from a bot, ${{ name }}`}
        accessibilityValue={{ text: time }}
        className="flex-row items-center gap-2.5"
      >
        <SenderFace feed={feed} view={view} size={CARD_FACE} />
        <AppText numberOfLines={1} className="min-w-0 shrink font-yunoo-medium text-sm">
          {name}
        </AppText>
        <AppText className="shrink-0 text-sm text-foreground-muted">
          {gt({ context: "kind of a message between bots" })`Question`}
        </AppText>
        <AppText className="ml-auto shrink-0 text-xs tabular-nums text-foreground-muted">
          {time}
        </AppText>
      </View>
      <AppText className="font-yunoo-medium text-base">{title}</AppText>
      {text(CARD_PADDING)}
    </View>
  );
}

/**
 * Mail from another bot, on one line unless it waits for an answer. Text it can't be read from shows
 * as `fallback`, an agent's message.
 */
export function BotMailMessage(props: {
  readonly feed: BotMailFeedView;
  readonly message: ThreadFeedMessage;
  readonly state: BotMailState | undefined;
  readonly fallback: () => ReactNode;
}) {
  const { feed, message, state } = props;
  const { environmentId, onSeeQuestion } = feed;
  const view = botMailView(message, useBotMail(environmentId), useEnvironmentBots(environmentId));
  const waits = state === "waiting";
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a question on screen is being read, with no tap to tell: its answer must not move the conversation
  useEffect(() => {
    if (waits) onSeeQuestion(message.id);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- marking a question twice changes nothing, and the feed hands a new callback on each render
  }, [waits, message.id]);
  return view === null ? (
    props.fallback()
  ) : (
    <ReceivedMail feed={feed} message={message} view={view} state={state} />
  );
}

function ReceivedMail(props: {
  readonly feed: BotMailFeedView;
  readonly message: ThreadFeedMessage;
  readonly view: BotMailView;
  readonly state: BotMailState | undefined;
}) {
  const { feed, message, view } = props;
  const m = useMessages();
  const end = useMailEnd(feed, view);
  const card = questionCardState({
    questionId: view.id,
    state: props.state,
    mail: useBotMail(feed.environmentId),
    end,
  });
  const shown = useHeldChange(card, card === null ? "line" : "card", () => {
    feed.onFold(message.id);
    if (end.answered !== null) {
      AccessibilityInfo.announceForAccessibility(questionEndText(end.answered, m));
    }
  });
  return shown !== null ? (
    <MailActions message={message} view={view}>
      <BotQuestionCard feed={feed} view={view} answer={shown} rowId={message.id} />
    </MailActions>
  ) : (
    <MailLine
      feed={feed}
      message={message}
      view={view}
      anchorKey={message.id}
      keepsApart
      width={feed.contentWidth}
    />
  );
}

/** Mail that came in a row, behind one line. */
export function BotMailGroup(props: {
  readonly feed: BotMailFeedView;
  readonly row: BotMailGroupRow;
}) {
  const { feed, row } = props;
  const { environmentId } = feed;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const mail = useBotMail(environmentId);
  const bots = useEnvironmentBots(environmentId);
  const mails = row.messages.flatMap((message) => {
    const view = botMailView(message, mail, bots);
    return view === null ? [] : [{ message, view }];
  });
  const views = mails.map(({ view }) => view);
  const count = views.length;
  const senders = botMailGroupSenders(views, locale, m);
  // Older messages can join from above, so any of the group's messages may have named it.
  const [first, ...rest] = row.messages.map(({ id }) => botMailGroupId(id));
  return (
    <MailDisclosure
      feed={feed}
      toggle={{ ids: [first ?? row.id, ...rest], anchorKey: row.id }}
      faces={
        <View className="shrink-0 flex-row gap-0.5">
          {botMailGroupFaces(views).map((view) => (
            <SenderFace key={view.senderName} feed={feed} view={view} />
          ))}
        </View>
      }
      label={
        <T>
          <Var>{count}</Var> messages:{" "}
          <Var>
            <MailName>{senders}</MailName>
          </Var>
        </T>
      }
      spoken={gt`${{ count }} messages from bots: ${{ senders }}`}
      at={views.at(-1)?.createdAt ?? null}
    >
      <MailLines>
        {mails.map(({ message, view }) => (
          <MailLine
            key={message.id}
            feed={feed}
            message={message}
            view={view}
            anchorKey={row.id}
            keepsApart={false}
            width={feed.contentWidth - MAIL_GROUP_INSET}
          />
        ))}
      </MailLines>
    </MailDisclosure>
  );
}
