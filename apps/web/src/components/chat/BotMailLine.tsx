import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  botMailEssential,
  clearSubject,
  isEndNotice,
  plainBotText,
} from "@yunoo/client-runtime/state/botMailLine";
import {
  type Bot,
  type BotId,
  type BotMessage,
  botMailIdFromThreadMessage,
  type ThreadId,
} from "@yunoo/contracts";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import { BotIcon, ChevronDownIcon } from "lucide-react";
import { use, useState, type ReactNode } from "react";

import { useBotMail, useBotsOf } from "../../state/bots";
import { useQuietThreadShell } from "../../state/entities";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import type { ChatMessage } from "../../types";
import { BotFace } from "../bots/BotFace";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { receivedMailOf } from "./arrangeTimelineRows";
import { BotMailBody } from "./BotMailBody";
import { MessageAuthorHeading } from "./TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

const FACE_SIZE = 18;
const FACES_IN_GROUP = 3;
const NAMES_IN_GROUP = 3;

/** A message from a bot, from the environment's mail or, once it left it, from the thread's own text. */
export interface BotMailView extends Pick<
  BotMessage,
  "id" | "type" | "subject" | "body" | "links"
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
  readonly startsOpen?: boolean;
  readonly onOpen?: () => void;
  readonly children: ReactNode;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const { ids, anchorKey, at, onOpen } = props;
  const { expandedEntries } = ctx.workGroupViewState;
  const [open, setOpen] = useState(
    () => props.startsOpen === true || ids.some((id) => expandedEntries.has(id)),
  );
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
  readonly asked?: { readonly id: string; readonly by: string; readonly text: string };
  readonly startsOpen?: boolean;
  readonly onOpen?: () => void;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { view, asked } = props;
  const name = plainBotText(view.senderName);
  return (
    <MailDisclosure
      ids={[`bot-mail-line:${asked?.id ?? view.id}`]}
      anchorKey={props.anchorKey}
      faces={<MailFace botId={view.senderBotId} threadId={view.senderThreadId} />}
      label={<MailLabel view={view} />}
      at={view.createdAt}
      {...(props.startsOpen ? { startsOpen: true } : {})}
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
      </MailPanel>
    </MailDisclosure>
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
  const names = [...new Set(views.map(({ senderName }) => plainBotText(senderName)))];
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
  /** A question answered while it was being read: its text stays open. */
  readonly startsOpen: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const { message, view } = props;
  return (
    <>
      <MessageAuthorHeading>{plainBotText(view.senderName)}</MessageAuthorHeading>
      <ReceivedMailLine
        view={view}
        anchorKey={message.id}
        startsOpen={props.startsOpen}
        onOpen={() => ctx.onKeepBotMailApart(message.id)}
      />
    </>
  );
}
