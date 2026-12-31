import type { Bot, BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "~/icons";
import { type ReactNode, useId, useState } from "react";

import { cn } from "~/lib/utils";
import { byDay } from "../../atelier/apps/appHistory.logic";
import type { ActivityDirection, ActivityKind, MailState } from "../../bots/botProfile.logic";
import { useMailWords } from "../../bots/useMailWords";
import ChatMarkdown from "../../ChatMarkdown";
import { ThreadDot, useThreadDot } from "../../ThreadDot";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../../ui/menu";
import { EmptyState } from "../EmptyState";
import { FlatFace } from "../FlatFace";
import { PageButton } from "../PageButton";
import { Segments } from "../Segments";
import { Block, BlockEmpty, FRAMED_ROW_CLASS, FramedList, FramedRow, FramedText } from "./Block";
import {
  type BotExchange,
  type botExchanges,
  type BotTaskEntry,
  filterExchanges,
} from "./botExchanges.logic";
import { useClockText, useDayHeading } from "./botTimes";

const STATE_CLASS: Record<MailState, string> = {
  sent: "text-nd-text-faint",
  waiting: "text-success-foreground",
  answered: "text-nd-text-faint",
  held: "text-warning-foreground",
  dropped: "text-destructive-foreground",
};

function ExchangeRow(props: {
  readonly environmentId: EnvironmentId;
  readonly exchange: BotExchange;
  readonly nameOf: (id: BotId) => string;
  readonly face: (id: BotId, size: number) => ReactNode;
}) {
  const gt = useGT();
  const id = useId();
  const clock = useClockText();
  const words = useMailWords();
  const { environmentId, exchange, face, nameOf } = props;
  const { head, letters, state } = exchange;
  const [isOpen, setOpen] = useState(false);
  const threadId = letters.reduce<ThreadId | null>(
    (found, letter) => found ?? letter.threadId,
    null,
  );
  const Chevron = isOpen ? ChevronDownIcon : ChevronRightIcon;
  return (
    <li>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? id : undefined}
        className={cn(FRAMED_ROW_CLASS, "h-13.5")}
        onClick={() => setOpen(!isOpen)}
      >
        {face(head.otherBotId, 26)}
        <FramedText
          title={head.message.subject}
          description={words.label(head, nameOf(head.otherBotId))}
        />{" "}
        <span className={cn("shrink-0 text-xs", STATE_CLASS[state])}>
          {words.state({ kind: head.kind, state })}
        </span>
        <span className="min-w-13 shrink-0 text-end text-xs text-nd-text-faint tabular-nums">
          {clock(exchange.at)}
        </span>
        <Chevron aria-hidden className="size-3.5 shrink-0 text-nd-text-muted" />
      </button>
      {isOpen ? (
        <div
          id={id}
          className="grid justify-items-start gap-2.5 border-t border-nd-line bg-nd-hover py-3 ps-13 pe-3.5"
        >
          {letters.map(({ key, message }) => {
            const dropped = words.dropped(message);
            return (
              <div key={key} className="flex max-w-full min-w-0 gap-2.5">
                <span className="flex h-5 shrink-0 items-center">
                  {face(message.fromBotId, 20)}
                </span>
                <div className="max-w-140 min-w-0">
                  {message.fromOwner === true ? (
                    <p className="mb-1 text-xs text-nd-text-muted">
                      {gt`Written by you, in place of ${{ name: nameOf(message.fromBotId) }}`}
                    </p>
                  ) : (
                    <span className="sr-only">{nameOf(message.fromBotId)}</span>
                  )}
                  <ChatMarkdown
                    className="text-nd-body text-nd-text"
                    text={message.body}
                    cwd={undefined}
                    parseRawHtml={false}
                  />
                  {dropped === null ? null : (
                    <p className="mt-1 text-xs text-warning-foreground">{dropped}</p>
                  )}
                </div>
              </div>
            );
          })}
          {threadId === null ? null : (
            <Link
              to="/$environmentId/$threadId"
              params={{ environmentId, threadId }}
              className="-mx-1 inline-flex items-center gap-1 rounded-sm px-1 text-nd-control text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              {gt`Open thread`}
              <ChevronRightIcon aria-hidden className="size-3.5" />
            </Link>
          )}
        </div>
      ) : null}
    </li>
  );
}

function TaskRow({ entry }: { readonly entry: BotTaskEntry }) {
  const gt = useGT();
  const navigate = useNavigate();
  const clock = useClockText();
  const { kind, thread } = entry.event;
  const { state, label } = useThreadDot(thread);
  return (
    <FramedRow
      icon={<ThreadDot state={state} label={label} />}
      description={kind === "started" ? gt`Started` : gt`Finished`}
      end={clock(entry.at)}
      onClick={() =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: thread.environmentId, threadId: thread.id },
        })
      }
    >
      {thread.title}
    </FramedRow>
  );
}

function Days<Row extends { readonly at: string }>(props: {
  readonly rows: ReadonlyArray<Row>;
  readonly children: (row: Row) => ReactNode;
}) {
  const heading = useDayHeading();
  return byDay(props.rows).map((day) => (
    <Block key={day.start} title={heading(day.start)}>
      <FramedList>{day.calls.map(props.children)}</FramedList>
    </Block>
  ));
}

/** What a bot and the others wrote each other, and when its threads began and ended. */
export function BotExchanges(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly feed: ReturnType<typeof botExchanges>;
  /** The bots of its machine. */
  readonly bots: ReadonlyArray<Bot>;
  /** False while `bots` may still miss some. */
  readonly loaded: boolean;
}) {
  const gt = useGT();
  const { bot, bots, environmentId, feed, loaded } = props;
  const [direction, setDirection] = useState<ActivityDirection>("all");
  const [kind, setKind] = useState<ActivityKind>("all");
  if (feed.exchanges.length === 0 && feed.tasks.length === 0) {
    return (
      <EmptyState
        title={gt`No message between bots yet`}
        description={gt`What ${{ name: bot.name }} asks the other bots, and what they ask back, appears here.`}
      />
    );
  }
  const find = (id: BotId) => bots.find((candidate) => candidate.id === id);
  const nameOf = (id: BotId) => find(id)?.name ?? (loaded ? gt`a deleted bot` : gt`a bot`);
  const face = (id: BotId, size: number) => {
    const found = find(id);
    return (
      <span aria-hidden className="flex shrink-0" style={{ width: size }}>
        {found === undefined ? null : (
          <FlatFace still environmentId={environmentId} bot={found} mood="idle" size={size} />
        )}
      </span>
    );
  };
  const kinds: ReadonlyArray<{ readonly value: ActivityKind; readonly label: string }> = [
    { value: "all", label: gt`All types` },
    { value: "question", label: gt`Questions` },
    { value: "handoff", label: gt`Handoffs` },
    { value: "reply", label: gt`Replies` },
    { value: "task", label: gt`Threads started and finished` },
  ];
  const shown = kind === "task" ? [] : filterExchanges(feed.exchanges, { direction, kind });
  const isEmpty = kind === "task" ? feed.tasks.length === 0 : shown.length === 0;
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <Segments
          label={gt`Direction`}
          value={direction}
          options={[
            { value: "all", label: gt`All` },
            {
              value: "sent",
              label: gt({ context: "filter on the messages a bot sent, plural" })`Sent`,
            },
            { value: "received", label: gt`Received` },
          ]}
          onValueChange={(next) => {
            setDirection(next);
            // A thread is neither sent nor received.
            if (kind === "task") setKind("all");
          }}
        />
        <Menu>
          <MenuTrigger render={<PageButton />}>
            {kinds.find((option) => option.value === kind)?.label}
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuRadioGroup
              value={kind}
              onValueChange={(next: ActivityKind) => {
                setKind(next);
                if (next === "task") setDirection("all");
              }}
            >
              {kinds.map((option) => (
                <MenuRadioItem key={option.value} value={option.value} closeOnClick>
                  {option.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
      </div>
      {isEmpty ? (
        <BlockEmpty>
          {kind !== "task" && feed.exchanges.length === 0
            ? gt`No message between bots yet`
            : gt`Nothing matches these filters.`}
        </BlockEmpty>
      ) : null}
      {kind === "task" ? (
        <Days rows={feed.tasks}>{(entry) => <TaskRow key={entry.key} entry={entry} />}</Days>
      ) : (
        <Days rows={shown}>
          {(exchange) => (
            <ExchangeRow
              key={exchange.key}
              environmentId={environmentId}
              exchange={exchange}
              nameOf={nameOf}
              face={face}
            />
          )}
        </Days>
      )}
    </>
  );
}
