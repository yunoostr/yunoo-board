import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { plainBotText } from "@yunoo/client-runtime/state/botMailLine";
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
import type { EnvironmentId, MessageId } from "@yunoo/contracts";
import * as Haptics from "expo-haptics";
import { T, useGT, useLocale, useMessages, Var } from "gt-react-native";
import { type ReactNode, useEffect } from "react";
import { type ColorValue, Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useEnvironmentBots } from "../../state/bot-directory";
import { useBotMail } from "../../state/bot-requests";
import { useQuietThreadShell } from "../../state/entities";
import type { BotMailGroupRow } from "./bot-mail-feed";
import { BotMailText } from "./BotMailText";
import { ThreadDisclosureChevron } from "./thread-work-log";

const FACE = 18;
const CARD_FACE = 24;
const CARD_PADDING = 16;
/** The rule of what a line opened stands under the middle of its face, and its text under the name. */
const RULE = { marginLeft: FACE / 2, borderLeftWidth: 1 } as const;
const TEXT_INSET = FACE / 2 + 1 + FACE;
const GROUP_INSET = FACE / 2 + 1 + 12;

/** What the lines of bot mail need from the conversation they are in. */
export interface BotMailFeedView {
  readonly environmentId: EnvironmentId;
  readonly contentWidth: number;
  readonly iconColor: ColorValue;
  readonly formatTime: (at: string) => string;
  /** The lines the reader opened, by the ids of `BotMailToggle`. */
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly onToggle: (toggle: BotMailToggle) => void;
  /** Tells that a question which waits for its answer was on screen. */
  readonly onSeeQuestion: (messageId: MessageId) => void;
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

function MailFace(props: {
  readonly environmentId: EnvironmentId;
  readonly view: BotMailView;
  readonly size: number;
}) {
  const { environmentId, size, view } = props;
  const bots = useEnvironmentBots(environmentId);
  const shell = useQuietThreadShell(
    view.senderBotId === null && view.senderThreadId !== null
      ? scopeThreadRef(environmentId, view.senderThreadId)
      : null,
  );
  const botId = view.senderBotId ?? shell?.source.botId;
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

/** One line that opens in place; its time is never cut. */
function MailDisclosure(props: {
  readonly feed: BotMailFeedView;
  readonly toggle: Omit<BotMailToggle, "open">;
  readonly faces: ReactNode;
  readonly label: ReactNode;
  /** The whole line, for a screen reader. */
  readonly spoken: string;
  readonly at: string | null;
  readonly children: ReactNode;
}) {
  const { at, feed, toggle } = props;
  const open = toggle.ids.some((id) => feed.expanded[id] === true);
  const time = at === null ? null : feed.formatTime(at);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.spoken}
        accessibilityState={{ expanded: open }}
        {...(time === null ? {} : { accessibilityValue: { text: time } })}
        onPress={() => {
          void Haptics.selectionAsync();
          feed.onToggle({ ...toggle, open: !open });
        }}
        className="min-h-[44px] flex-row items-center gap-2.5 active:opacity-55"
      >
        {props.faces}
        <AppText
          numberOfLines={1}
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

const Name = ({ children }: { readonly children: string }) => (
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
            <Name>{name}</Name>
          </Var>{" "}
          did not reply: <Var>{text}</Var>
        </T>
      );
    case "question":
      return (
        <T>
          <Var>
            <Name>{name}</Name>
          </Var>{" "}
          asks: <Var>{text}</Var>
        </T>
      );
    case "handoff":
      return (
        <T>
          <Var>
            <Name>{name}</Name>
          </Var>{" "}
          hands over: <Var>{text}</Var>
        </T>
      );
    case "reply":
      return (
        <T>
          <Var>
            <Name>{name}</Name>
          </Var>{" "}
          replies: <Var>{text}</Var>
        </T>
      );
  }
}

/** A message received from another bot: who, what for and the essential, then the whole text. */
function MailLine(props: {
  readonly feed: BotMailFeedView;
  readonly messageId: MessageId;
  readonly view: BotMailView;
  readonly anchorKey: string;
  /** Set on a line of its own: no group closes over it once it was opened. */
  readonly keepsApart: boolean;
  readonly width: number;
}) {
  const { feed, messageId, view } = props;
  const gt = useGT();
  const line = botMailLineText(botMailLine(view), useMessages());
  return (
    <MailDisclosure
      feed={feed}
      toggle={{
        ids: [botMailLineId(messageId)],
        anchorKey: props.anchorKey,
        ...(props.keepsApart ? { apart: messageId } : {}),
      }}
      faces={<MailFace environmentId={feed.environmentId} view={view} size={FACE} />}
      label={<MailLabel view={view} />}
      spoken={gt`Message from a bot. ${{ line }}`}
      at={view.createdAt}
    >
      <View className="mb-2 border-border" style={[RULE, { paddingLeft: FACE }]}>
        <BotMailText
          links={view.links}
          senderName={plainBotText(view.senderName)}
          fromOwner={view.fromOwner === true}
          senderThreadId={view.senderThreadId}
          environmentId={feed.environmentId}
          subject={plainBotText(view.subject)}
        >
          {feed.renderBody(view.body, props.width - TEXT_INSET)}
        </BotMailText>
      </View>
    </MailDisclosure>
  );
}

/**
 * A question from another bot in full, while it waits for an answer and as long as the reader who saw
 * it wait stays. It is the one place that draws it: a way to answer from the conversation belongs
 * here.
 */
function BotQuestionCard(props: { readonly feed: BotMailFeedView; readonly view: BotMailView }) {
  const { feed, view } = props;
  const gt = useGT();
  const name = plainBotText(view.senderName);
  const time = feed.formatTime(view.createdAt);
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
        <MailFace environmentId={feed.environmentId} view={view} size={CARD_FACE} />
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
      <AppText className="font-yunoo-medium text-base">{view.subject}</AppText>
      <BotMailText
        links={view.links}
        senderName={name}
        fromOwner={false}
        senderThreadId={view.senderThreadId}
        environmentId={feed.environmentId}
      >
        {feed.renderBody(view.body, feed.contentWidth - 2 * (CARD_PADDING + 1) - 14)}
      </BotMailText>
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
  if (view === null) return props.fallback();
  return waits || state === "unsure" || state === "answered" ? (
    <BotQuestionCard feed={feed} view={view} />
  ) : (
    <MailLine
      feed={feed}
      messageId={message.id}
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
    return view === null ? [] : [{ id: message.id, view }];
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
            <MailFace key={view.senderName} environmentId={environmentId} view={view} size={FACE} />
          ))}
        </View>
      }
      label={
        <T>
          <Var>{count}</Var> messages:{" "}
          <Var>
            <Name>{senders}</Name>
          </Var>
        </T>
      }
      spoken={gt`${{ count }} messages from bots: ${{ senders }}`}
      at={views.at(-1)?.createdAt ?? null}
    >
      <View className="mb-1.5 border-border pl-3" style={RULE}>
        {mails.map(({ id, view }) => (
          <MailLine
            key={id}
            feed={feed}
            messageId={id}
            view={view}
            anchorKey={row.id}
            keepsApart={false}
            width={feed.contentWidth - GROUP_INSET}
          />
        ))}
      </View>
    </MailDisclosure>
  );
}
