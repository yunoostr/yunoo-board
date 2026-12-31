import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  botMailEssential,
  clearSubject,
  isEndNotice,
  plainBotText,
} from "@yunoo/client-runtime/state/botMailLine";
import { replyToRequest } from "@yunoo/client-runtime/state/botRequests";
import {
  type Bot,
  type BotId,
  type BotMessage,
  botMailIdFromThreadMessage,
  type ThreadId,
} from "@yunoo/contracts";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import { use, useEffect, useRef, useState, type ReactNode } from "react";

import { BotIcon, ChevronDownIcon } from "~/icons";
import { useBotMail, useBotsOf } from "../../state/bots";
import { useQuietThreadShell } from "../../state/entities";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import type { ChatMessage } from "../../types";
import { BotFace } from "../bots/BotFace";
import ChatMarkdown from "../ChatMarkdown";
import { UnsentText } from "../new-design/requests/UnsentText";
import { useInPlaceEnd } from "../new-design/requests/useAnswerInPlace";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { receivedMailOf } from "./arrangeTimelineRows";
import { BotMailBody } from "./BotMailBody";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

const FACE_SIZE = 18;
const FACES_IN_GROUP = 3;
const NAMES_IN_GROUP = 3;
/** Enough of an answer to fill its line. */
const ANSWER_SOURCE = 1_000;

/** A message from a bot, from the environment's mail or, once it left it, from the thread's own text. */
export interface BotMailView extends Pick<
  BotMessage,
  "id" | "type" | "subject" | "body" | "links" | "fromOwner"
> {
  readonly senderName: string;
  readonly senderBotId: BotId | null;
  readonly senderThreadId: ThreadId | null;
  readonly createdAt: string;
}

export const storedMailView = (message: BotMessage, bots: ReadonlyArray<Bot>): BotMailView => ({
  ...message,
  senderName: bots.find((bot) => bot.id === message.fromBotId)?.name ?? message.fromBotId,
  senderBotId: message.fromBotId,
  senderThreadId: message.fromThreadId,
});

function mailViewOf(
  message: ChatMessage,
  mail: ReadonlyArray<BotMessage>,
  bots: ReadonlyArray<Bot>,
): BotMailView | null {
  const id = botMailIdFromThreadMessage(message.id);
  const stored = id === null ? undefined : mail.find((candidate) => candidate.id === id);
  const received = receivedMailOf(message);
  if (stored !== undefined) {
    const view = storedMailView(stored, bots);
    // A bot that is gone keeps the name it wrote under.
    const known = bots.some((bot) => bot.id === stored.fromBotId);
    return known || received === null ? view : { ...view, senderName: received.senderName };
  }
  return received === null
    ? null
    : {
        ...received,
        senderBotId: null,
        senderThreadId: message.senderThreadId ?? null,
        createdAt: message.createdAt,
      };
}

/** The bot mail a thread message carries; null when the message is anything else. */
export function useBotMailView(message: ChatMessage): BotMailView | null {
  const environmentId = use(TimelineRowCtx).activeThreadEnvironmentId;
  const mail = useBotMail(environmentId);
  const { bots } = useBotsOf(environmentId);
  return mailViewOf(message, mail, bots);
}

/** The face of a bot, by its id or by the thread it wrote from; a plain icon once it is gone. */
export function MailFace(props: {
  readonly botId: BotId | null;
  readonly threadId: ThreadId | null;
}) {
  const environmentId = use(TimelineRowCtx).activeThreadEnvironmentId;
  const { bots } = useBotsOf(environmentId);
  const shell = useQuietThreadShell(
    props.botId === null && props.threadId !== null
      ? scopeThreadRef(environmentId, props.threadId)
      : null,
  );
  const botId = props.botId ?? shell?.source.botId;
  const bot = bots.find((candidate) => candidate.id === botId);
  return (
    <span aria-hidden className="flex size-4.5 shrink-0 items-center justify-center">
      {bot === undefined ? (
        <BotIcon className="size-3.5" />
      ) : (
        <BotFace environmentId={environmentId} bot={bot} size={FACE_SIZE} />
      )}
    </span>
  );
}

/** A bot's words inside a line of the app: plain text that keeps to its own direction. */
const Said = ({ children }: { readonly children: string }) => <bdi>{children}</bdi>;

/**
 * One line that opens in place. What the reader opened stays so while they read: through new
 * messages, and when the row leaves the screen and comes back.
 */
export function MailDisclosure(props: {
  /** What the open state is kept under; opening writes the first, and any of them counts as open. */
  readonly ids: readonly [string, ...string[]];
  /** The row that holds the line, which stays in place as it opens. */
  readonly anchorKey: string;
  readonly faces: ReactNode;
  readonly label: ReactNode;
  readonly at: string | null;
  readonly onOpen?: () => void;
  readonly children: ReactNode;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const { ids, anchorKey, at, onOpen } = props;
  const { expandedEntries } = ctx.workGroupViewState;
  const [open, setOpen] = useState(() => ids.some((id) => expandedEntries.has(id)));
  const toggle = (next: boolean) => {
    ctx.onToggleWorkEntry(anchorKey);
    for (const id of ids) expandedEntries.delete(id);
    if (next) {
      expandedEntries.add(ids[0]);
      onOpen?.();
    }
    setOpen(next);
  };
  return (
    <Collapsible open={open || ctx.findActive} onOpenChange={toggle} data-bot-mail-line="">
      <CollapsibleTrigger
        data-scroll-anchor-ignore
        className="group/mail flex min-h-7 max-w-full items-center gap-2 rounded-md px-1 text-start text-muted-foreground text-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 data-panel-open:text-foreground"
      >
        {props.faces}
        <span className="min-w-0 truncate">{props.label}</span>
        {at === null ? null : (
          <SharedTooltipTrigger
            render={<span className="shrink-0 text-muted-foreground text-xs tabular-nums" />}
            label={formatChatTimestampTooltip(at, ctx.timestampFormat, m)}
          >
            {formatDayAwareTimestamp(at, ctx.timestampFormat, undefined, undefined, m)}
          </SharedTooltipTrigger>
        )}
        <ChevronDownIcon
          aria-hidden
          className="-ms-1 size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-panel-open/mail:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>{props.children}</CollapsiblePanel>
    </Collapsible>
  );
}

/** What a line opens to, under a rule that starts at its bot's face. */
export const MailPanel = ({ children }: { readonly children: ReactNode }) => (
  <div className="ms-3 mt-1 mb-3 flex flex-col gap-2 border-s ps-4 text-sm wrap-anywhere">
    {children}
  </div>
);

/** What a line of mail answers: a question of the thread that shows it. */
interface AskedQuestion {
  readonly id: string;
  readonly by: string;
  readonly byBotId: BotId | null;
  readonly text: string;
}

/**
 * How a question between two bots ended, for a line that shows the question or its answer: by the
 * person in place of the bot asked, or by that bot while they were writing.
 */
export function useQuestionEnd(view: BotMailView, asked?: AskedQuestion) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const environmentId = ctx.activeThreadEnvironmentId;
  const mail = useBotMail(environmentId);
  const { bots } = useBotsOf(environmentId);
  const isQuestion = view.type === "question";
  const answer = isQuestion ? replyToRequest(mail, view.id) : view.type === "reply" ? view : null;
  const reply = answer !== null && !isEndNotice(answer) ? answer : null;
  const questionId = asked?.id ?? (isQuestion ? view.id : null);
  const { late, unsent, forget } = useInPlaceEnd(environmentId, questionId ?? "", reply);
  const reader = bots.find(({ id }) => id === ctx.botId)?.name ?? ctx.botId ?? gt`a bot`;
  const sender = plainBotText(view.senderName);
  return {
    /** Null for any other end, and before it. */
    answered:
      reply === null || !(reply.fromOwner === true || late)
        ? null
        : {
            by: reply.fromOwner === true ? ("person" as const) : ("bot" as const),
            body: reply.body,
            text:
              reply.fromOwner === true
                ? plainBotText(reply.body.slice(0, ANSWER_SOURCE))
                : botMailEssential(reply),
            asker: isQuestion ? sender : (asked?.by ?? plainBotText(reader)),
            askerBotId: isQuestion ? view.senderBotId : (asked?.byBotId ?? ctx.botId),
            replaced: isQuestion ? plainBotText(reader) : sender,
          },
    unsent,
    forget,
  };
}

type QuestionEnd = NonNullable<ReturnType<typeof useQuestionEnd>["answered"]>;

function QuestionEndLabel({ end }: { readonly end: QuestionEnd }) {
  const asker = <Said>{end.asker}</Said>;
  const replaced = <Said>{end.replaced}</Said>;
  const text = <Said>{end.text}</Said>;
  return end.by === "person" ? (
    <T>
      You answered{" "}
      <span className="font-medium">
        <Var>{asker}</Var>
      </span>{" "}
      in place of <Var>{replaced}</Var>: <Var>{text}</Var>
    </T>
  ) : (
    <T>
      <span className="font-medium">
        <Var>{replaced}</Var>
      </span>{" "}
      answered <Var>{asker}</Var> before you: <Var>{text}</Var>
    </T>
  );
}

function MailLabel({ view }: { readonly view: BotMailView }) {
  const name = <Said>{plainBotText(view.senderName)}</Said>;
  const ended = isEndNotice(view);
  const text = <Said>{ended ? clearSubject(view.subject) : botMailEssential(view)}</Said>;
  if (ended) {
    return (
      <T>
        <span className="font-medium">
          <Var>{name}</Var>
        </span>{" "}
        did not reply: <Var>{text}</Var>
      </T>
    );
  }
  switch (view.type) {
    case "question":
      return (
        <T>
          <span className="font-medium">
            <Var>{name}</Var>
          </span>{" "}
          asks: <Var>{text}</Var>
        </T>
      );
    case "handoff":
      return (
        <T>
          <span className="font-medium">
            <Var>{name}</Var>
          </span>{" "}
          hands over: <Var>{text}</Var>
        </T>
      );
    case "reply":
      return (
        <T>
          <span className="font-medium">
            <Var>{name}</Var>
          </span>{" "}
          replies: <Var>{text}</Var>
        </T>
      );
  }
}

/** A message received from another bot: who, what for and the essential, then the whole text. */
export function ReceivedMailLine(props: {
  readonly view: BotMailView;
  readonly anchorKey: string;
  /** What this thread had asked, when the message answers it. */
  readonly asked?: AskedQuestion;
  readonly onOpen?: () => void;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { view, asked } = props;
  const name = plainBotText(view.senderName);
  const { answered, unsent, forget } = useQuestionEnd(view, asked);
  const line = (
    <MailDisclosure
      // What the person answered folds, as their other answers do, even if they had it open.
      ids={[
        answered === null
          ? `bot-mail-line:${asked?.id ?? view.id}`
          : `bot-mail-line:${asked?.id ?? view.id}:answered`,
      ]}
      anchorKey={props.anchorKey}
      faces={
        answered === null ? (
          <MailFace botId={view.senderBotId} threadId={view.senderThreadId} />
        ) : (
          <MailFace botId={answered.askerBotId} threadId={null} />
        )
      }
      label={answered === null ? <MailLabel view={view} /> : <QuestionEndLabel end={answered} />}
      at={view.createdAt}
      {...(props.onOpen ? { onOpen: props.onOpen } : {})}
    >
      <MailPanel>
        {asked === undefined ? null : (
          <p className="text-muted-foreground text-xs">
            {gt`${{ name: asked.by }} had asked: ${{ text: asked.text }}`}
          </p>
        )}
        <BotMailBody
          message={view}
          senderName={name}
          view={ctx}
          subject={plainBotText(view.subject)}
        />
        {answered === null || view.type !== "question" ? null : (
          <div className="border-s-2 ps-3">
            <p className="mb-1 text-muted-foreground text-xs">
              {answered.by === "person"
                ? gt`Your answer`
                : gt`Written by ${{ name: answered.replaced }}, not by you`}
            </p>
            <ChatMarkdown
              text={answered.body}
              cwd={ctx.markdownCwd}
              threadRef={ctx.threadRef ?? undefined}
              lineBreaks
              skills={ctx.skills}
              headingLevelOffset={MESSAGE_HEADING_LEVEL}
              onImageExpand={ctx.onImageExpand}
            />
          </div>
        )}
      </MailPanel>
    </MailDisclosure>
  );
  return (
    <>
      {line}
      {unsent === null ? null : (
        <div className="ps-7.5 pt-0.5 pb-2">
          <UnsentText text={unsent} onErase={forget} />
        </div>
      )}
    </>
  );
}

/** Gives the line that takes the place of an answer's field the focus that was in it. */
export function KeepsFocus({
  shown,
  children,
}: {
  /** What stands here; another value is another line. */
  readonly shown: string;
  readonly children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  const stood = useRef(shown);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- what had the browser's focus is gone with the field: its line takes it
  useEffect(() => {
    if (stood.current === shown) return;
    stood.current = shown;
    if (!hadFocus.current || document.activeElement !== document.body) return;
    root.current
      ?.querySelector<HTMLElement>("[data-bot-mail-line] > button")
      ?.focus({ preventScroll: true });
  }, [shown]);
  return (
    <div
      ref={root}
      onFocus={() => {
        hadFocus.current = true;
      }}
      onBlur={(event) => {
        // Without a next element, what had the focus may only be gone: the effect above looks.
        if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget)) {
          hadFocus.current = false;
        }
      }}
    >
      {children}
    </div>
  );
}

/** Mail that came in a row, behind one line. */
export function BotMailGroupRow({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "bot-mail-group" }>;
}) {
  const environmentId = use(TimelineRowCtx).activeThreadEnvironmentId;
  const mail = useBotMail(environmentId);
  const { bots } = useBotsOf(environmentId);
  const views = row.messages.flatMap((message) => mailViewOf(message, mail, bots) ?? []);
  const label = useGroupLabel(views);
  // Older messages can join from above, so any of the group's messages may have named it.
  const [first, ...others] = row.messages.map(({ id }) => `bot-mail-group:${id}`);
  const senders = [...new Map(views.map((view) => [view.senderName, view])).values()];
  return (
    <MailDisclosure
      ids={[first ?? row.id, ...others]}
      anchorKey={row.id}
      faces={
        <span aria-hidden className="flex shrink-0 gap-0.5">
          {senders.slice(0, FACES_IN_GROUP).map((view) => (
            <MailFace
              key={view.senderName}
              botId={view.senderBotId}
              threadId={view.senderThreadId}
            />
          ))}
        </span>
      }
      label={label}
      at={views.at(-1)?.createdAt ?? null}
    >
      <ul className="ms-3 mb-1.5 flex flex-col border-s ps-3">
        {views.map((view) => (
          <li key={view.id}>
            <ReceivedMailLine view={view} anchorKey={row.id} />
          </li>
        ))}
      </ul>
    </MailDisclosure>
  );
}

function useGroupLabel(views: ReadonlyArray<BotMailView>): ReactNode {
  const locale = useLocale();
  const gt = useGT();
  const names = [
    ...new Set(
      views.map(({ fromOwner, senderName }) =>
        fromOwner === true
          ? gt({ context: "author of the user's own message" })`You`
          : plainBotText(senderName),
      ),
    ),
  ];
  const count = views.length;
  if (names.length <= NAMES_IN_GROUP) {
    const all = new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
    return (
      <T>
        <Var>{count}</Var> messages:{" "}
        <span className="font-medium">
          <Var>
            <Said>{all}</Said>
          </Var>
        </span>
      </T>
    );
  }
  const some = names.slice(0, 2).join(", ");
  const others = names.length - 2;
  return (
    <T>
      <Var>{count}</Var> messages:{" "}
      <span className="font-medium">
        <Var>
          <Said>{some}</Said>
        </Var>{" "}
        and <Var>{others}</Var> others
      </span>
    </T>
  );
}

/** A message received on its own, outside any group. */
export function ReceivedMailRow(props: {
  readonly message: ChatMessage;
  readonly view: BotMailView;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { message, view } = props;
  return (
    <>
      <MessageAuthorHeading>
        {view.fromOwner === true
          ? gt({ context: "author of the user's own message" })`You`
          : plainBotText(view.senderName)}
      </MessageAuthorHeading>
      <ReceivedMailLine
        view={view}
        anchorKey={message.id}
        onOpen={() => ctx.onKeepBotMailApart(message.id)}
      />
    </>
  );
}
