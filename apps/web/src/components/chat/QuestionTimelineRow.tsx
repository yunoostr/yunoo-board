import { scopeThreadRef, scopedThreadKey } from "@yunoo/client-runtime/environment";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import type { BotId, ScopedThreadRef } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react";
import { type ReactNode, use, useEffect, useRef, useState } from "react";

import { rememberAskPlace } from "../../botWaitPanelStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";
import { endAnswer, useAnswerSends } from "../../questionAnswers";
import type { PendingUserInput } from "../../session-logic";
import { useBotsOf } from "../../state/bots";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { ApprovalCard } from "../new-design/requests/ApprovalCard";
import { useApprovalWords } from "../new-design/requests/approvalWords";
import { QuestionCard } from "../new-design/requests/QuestionCard";
import {
  AnsweredAsk,
  type AnsweredBy,
  askTitle,
  FoldedAsk,
  useAnswerSummary,
} from "../new-design/requests/QuestionLines";
import { LeftInQuestion, useLeftInQuestions } from "../new-design/requests/LeftInQuestion";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  type ConversationAsk,
  type OpenAsk,
  openAskOf,
  patchThreadAsks,
  useThreadAsks,
} from "./conversationAsks";
import { useConversationAsks } from "./useConversationAsks";
import {
  TimelineRowCtx,
  type TimelineRow,
  type TimelineRowSharedState,
} from "./timelineRowContext";

type QuestionRow = Extract<TimelineRow, { kind: "question" }>;
type ShownAsk = Exclude<ConversationAsk, { kind: "place" }>;
/** What a question needs from where it is drawn. */
type AskPlaceView = Pick<
  TimelineRowSharedState,
  "threadRef" | "markdownCwd" | "timestampFormat" | "onOpenThread"
>;

/** What is asked of the person, or what they answered, where it came in the conversation. */
export function QuestionTimelineRow({ row }: { readonly row: QuestionRow }) {
  const { ask } = row;
  return ask.kind === "place" ? (
    <div aria-hidden data-question-place="" style={{ height: ask.height }} />
  ) : (
    <AskRow key={ask.requestId} ask={ask} open={row.open} rowId={row.id} />
  );
}

/** How long a row keeps its height before it is worth remembering: longer than a fold takes. */
const SETTLED_MS = 400;

function AskRow({
  ask,
  open,
  rowId,
}: {
  readonly ask: ShownAsk;
  readonly open: boolean;
  readonly rowId: string;
}) {
  const ctx = use(TimelineRowCtx);
  const { environmentId, threadId, requestId, botId } = ask;
  const { bots } = useBotsOf(environmentId);
  const bot = bots.find((one) => one.id === botId) ?? null;
  const name = bot?.name ?? botId;
  const asker = { bot, name, environmentId };
  const key = userInputDraftKey(environmentId, threadId, requestId);
  const send = useAnswerSends((state) => state[key]);

  // The card folds away with what it asked, which the answered row no longer has.
  const [asked, setAsked] = useState<OpenAsk | null>(ask.kind === "answered" ? null : ask);
  if (ask.kind !== "answered" && asked !== ask) setAsked(ask);
  const answered = ask.kind === "answered" ? ask : null;
  const wasOpen = answered !== null && asked !== null;

  const line = useRef<HTMLButtonElement>(null);
  const hadFocus = useRef(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the card that had the browser's focus is gone: its answer takes it, and the screen learns who answered
  useEffect(() => {
    if (!wasOpen) return;
    if (hadFocus.current) line.current?.focus({ preventScroll: true });
    hadFocus.current = false;
    // Nothing left from here, or nothing that was confirmed: another answer closed it.
    const last = useAnswerSends.getState()[key];
    if (last === undefined || last.status === "failed") {
      endAnswer(key, { status: "closed", here: false });
    }
  }, [key, wasOpen]);

  const covered = ctx.asksCovered;
  const remember = useStableCallback((height: number) => {
    // Under a design the card is folded away: that is not the place it takes.
    if (covered || ctx.threadRef === null) return;
    rememberAskPlace(ctx.threadRef, { requestId, createdAt: ask.createdAt, height });
  });
  const measure = useStableCallback((element: HTMLDivElement | null) => {
    if (element === null || !ask.waited || ctx.threadRef === null) return;
    let settled: ReturnType<typeof setTimeout> | undefined;
    const stop = observeResize(element, () => {
      clearTimeout(settled);
      settled = setTimeout(() => remember(element.offsetHeight), SETTLED_MS);
    });
    return () => {
      clearTimeout(settled);
      stop();
    };
  });

  const openTask = ask.waited ? () => ctx.onOpenThread(threadId, environmentId) : undefined;
  const [expanded, setExpanded] = useState(() => ctx.workGroupViewState.expandedEntries.has(rowId));
  return (
    <div
      ref={measure}
      data-question-row={requestId}
      onFocus={() => {
        hadFocus.current = true;
      }}
      onBlur={(event) => {
        // Without a next element, a button turned off under the focus: it is still this card's.
        if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget)) {
          hadFocus.current = false;
        }
      }}
    >
      <Fold open={answered === null && open && !covered}>
        {asked === null || covered ? null : <OpenAskCard ask={asked} view={ctx} asker={asker} />}
      </Fold>
      <Fold open={answered === null && !open && !covered}>
        {asked === null || covered ? null : <FoldedAskLine ask={asked} view={ctx} asker={asker} />}
      </Fold>
      <Fold open={answered !== null}>
        {answered === null ? null : (
          <AnsweredRow
            ref={line}
            ask={answered}
            asker={asker}
            by={
              answered.by === "person" && send?.status === "closed" && !send.here
                ? "elsewhere"
                : answered.by
            }
            view={ctx}
            // Find shows what it looks for.
            open={expanded || ctx.findActive}
            onToggle={() => {
              ctx.onToggleWorkEntry(rowId);
              if (expanded) ctx.workGroupViewState.expandedEntries.delete(rowId);
              else ctx.workGroupViewState.expandedEntries.add(rowId);
              setExpanded(!expanded);
            }}
            announced={wasOpen}
            coveredHere={covered && ask.waited}
            onOpenTask={openTask}
          />
        )}
      </Fold>
    </div>
  );
}

/** One of the shapes of a question, which opens as the other closes. */
function Fold({ open, children }: { readonly open: boolean; readonly children: ReactNode }) {
  return (
    <Collapsible open={open}>
      <CollapsiblePanel inert={!open}>{children}</CollapsiblePanel>
    </Collapsible>
  );
}

type Asker = Parameters<typeof FoldedAsk>[0]["asker"];

function OpenAskCard({
  ask,
  view,
  asker: { bot, name },
}: {
  readonly ask: OpenAsk;
  readonly view: AskPlaceView;
  readonly asker: Asker;
}) {
  const threadKey = view.threadRef === null ? null : scopedThreadKey(view.threadRef);
  const takesFocus = useThreadAsks(threadKey, ({ focus }) => focus === ask.requestId);
  const time = <AskTime at={ask.createdAt} format={view.timestampFormat} />;
  if (ask.kind === "approval") {
    return name === null ? null : (
      <ApprovalCard
        item={ask.item}
        environmentId={ask.environmentId}
        bot={bot}
        name={name}
        time={time}
        onOpenTask={() => view.onOpenThread(ask.threadId, ask.environmentId)}
      />
    );
  }
  const { question } = ask;
  const pending: PendingUserInput =
    "dismissible" in question
      ? question
      : {
          requestId: question.requestId,
          createdAt: question.createdAt,
          questions: question.questions.map((one) => ({
            ...one,
            multiSelect: one.multiSelect ?? false,
          })),
          responseCapability: question.responseCapability,
          dismissible: false,
        };
  return (
    <QuestionCard
      question={pending}
      threadRef={scopeThreadRef(ask.environmentId, ask.threadId)}
      bot={bot}
      name={name}
      waitedIn={ask.waited ? threadKey : null}
      time={time}
      cwd={view.markdownCwd}
      takesFocus={takesFocus}
      onFocusTaken={() => {
        if (threadKey !== null) patchThreadAsks(threadKey, { focus: null });
      }}
    />
  );
}

function FoldedAskLine({
  ask,
  view: { threadRef },
  asker,
}: {
  readonly ask: OpenAsk;
  readonly view: AskPlaceView;
  readonly asker: Asker;
}) {
  const words = useApprovalWords(
    ask.kind === "approval" ? ask.item.requestKind : "command",
    asker.name,
  );
  return (
    <FoldedAsk
      asker={asker}
      approval={ask.kind === "approval"}
      title={ask.kind === "approval" ? (ask.item.reason ?? words.title) : askTitle(ask)}
      onOpen={() => {
        if (threadRef === null) return;
        const { requestId } = ask;
        patchThreadAsks(scopedThreadKey(threadRef), { chosen: requestId, focus: requestId });
      }}
    />
  );
}

function AnsweredRow({
  ref,
  ask,
  asker,
  by,
  view,
  open,
  onToggle,
  announced,
  coveredHere = false,
  onOpenTask,
}: Pick<
  Parameters<typeof AnsweredAsk>[0],
  "ref" | "ask" | "asker" | "open" | "onToggle" | "onOpenTask"
> & {
  readonly by: AnsweredBy;
  readonly view: AskPlaceView;
  /** It was waiting on this screen: a screen reader learns that it no longer does. */
  readonly announced: boolean;
  /** Something stands over this line: what did not leave is shown there. */
  readonly coveredHere?: boolean;
}) {
  const gt = useGT();
  const summary = useAnswerSummary(ask);
  return (
    <div>
      <p role="status" className="sr-only">
        {!announced
          ? null
          : ask.by === "dismissed" || ask.by === "nobody"
            ? gt`This question is no longer waiting for an answer.`
            : gt`This question is answered`}
      </p>
      <AnsweredAsk
        ref={ref}
        ask={ask}
        asker={asker}
        by={by}
        summary={summary}
        time={
          ask.answeredAt === null ? null : (
            <AskTime at={ask.answeredAt} format={view.timestampFormat} />
          )
        }
        view={view}
        open={open}
        onToggle={onToggle}
        onOpenTask={onOpenTask}
      />
      {coveredHere ? null : (
        <LeftInQuestion
          asked={ask}
          answers={ask.answers}
          className={asker.bot === null ? "ps-0.5 pt-0.5 pb-2" : "ps-7 pt-0.5 pb-2"}
        />
      )}
    </div>
  );
}

function AskTime({
  at,
  format,
}: {
  readonly at: string;
  readonly format: AskPlaceView["timestampFormat"];
}) {
  const m = useMessages();
  return (
    <SharedTooltipTrigger render={<span />} label={formatChatTimestampTooltip(at, format, m)}>
      {formatDayAwareTimestamp(at, format, undefined, undefined, m)}
    </SharedTooltipTrigger>
  );
}

/**
 * What is asked of the person, over the message field that stands on what covers the conversation.
 * The row in the conversation leaves its card to this one meanwhile.
 */
export function CoveredAsks({
  questions,
  botId,
  threadRef,
  ...view
}: AskPlaceView & {
  readonly threadRef: ScopedThreadRef;
  readonly questions: ReadonlyArray<PendingUserInput>;
  readonly botId: BotId | null;
}) {
  const asks = useConversationAsks(threadRef, questions, botId) ?? [];
  const chosen = useThreadAsks(scopedThreadKey(threadRef), (state) => state.chosen);
  const left = useLeftInQuestions(threadRef);
  const { bots } = useBotsOf(threadRef.environmentId);
  const opened = openAskOf(asks, chosen);
  const shown = asks.filter(
    (ask): ask is ShownAsk =>
      ask.kind === "question" ||
      ask.kind === "approval" ||
      (ask.kind === "answered" && left.some(({ requestId }) => requestId === ask.requestId)),
  );
  if (shown.length === 0) return null;
  return (
    <div
      data-covered-asks=""
      className="mb-2 flex max-h-[min(28rem,50dvh)] flex-col gap-1 overflow-y-auto overscroll-contain"
    >
      {shown.map((ask) => {
        const bot = bots.find(({ id }) => id === ask.botId) ?? null;
        const asker = { bot, name: bot?.name ?? ask.botId, environmentId: ask.environmentId };
        const place = { ...view, threadRef };
        return ask.kind === "answered" ? (
          <LeftAskRow key={ask.requestId} ask={ask} view={place} asker={asker} />
        ) : ask === opened ? (
          <OpenAskCard key={ask.requestId} ask={ask} view={place} asker={asker} />
        ) : (
          <FoldedAskLine key={ask.requestId} ask={ask} view={place} asker={asker} />
        );
      })}
    </div>
  );
}

/** A closed question that something typed or attached did not leave for. */
function LeftAskRow({
  ask,
  view,
  asker,
}: {
  readonly ask: Extract<ConversationAsk, { kind: "answered" }>;
  readonly view: AskPlaceView;
  readonly asker: Asker;
}) {
  const [open, setOpen] = useState(false);
  const key = userInputDraftKey(ask.environmentId, ask.threadId, ask.requestId);
  const send = useAnswerSends((state) => state[key]);
  // The answer that closed it is on its way out of this window.
  if (send?.status === "sending" || (send?.status === "closed" && send.here)) return null;
  return (
    <AnsweredRow
      ask={ask}
      asker={asker}
      by={ask.by === "person" && send?.status === "closed" ? "elsewhere" : ask.by}
      view={view}
      open={open}
      onToggle={() => setOpen(!open)}
      announced
      onOpenTask={() => view.onOpenThread(ask.threadId, ask.environmentId)}
    />
  );
}
