import { scopeThreadRef, scopedThreadKey } from "@yunoo/client-runtime/environment";
import { userInputDraftKey } from "@yunoo/client-runtime/state/thread-requests";
import { useGT, useMessages } from "gt-react";
import { type ReactNode, use, useEffect, useRef, useState } from "react";

import { rememberAskPlace } from "../../botWaitPanelStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";
import {
  endAnswer,
  forgetAnswerDraft,
  forgetUnsentText,
  typedTexts,
  useAnswerSends,
  usePendingUserInputAnswers,
  useUnsentAnswerText,
} from "../../questionAnswers";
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
import { UnsentText } from "../new-design/requests/UnsentText";
import { Collapsible, CollapsiblePanel } from "../ui/collapsible";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  type ConversationAsk,
  type OpenAsk,
  patchThreadAsks,
  useThreadAsks,
} from "./conversationAsks";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

type QuestionRow = Extract<TimelineRow, { kind: "question" }>;
type ShownAsk = Exclude<ConversationAsk, { kind: "place" }>;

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
    const { [key]: last } = useAnswerSends.getState();
    if (last === undefined || last.status === "failed") {
      endAnswer(key, { status: "closed", here: false });
    }
  }, [key, wasOpen]);

  const measure = useStableCallback((element: HTMLDivElement | null) => {
    if (element === null || !ask.waited || ctx.threadRef === null) return;
    let settled: ReturnType<typeof setTimeout> | undefined;
    const { threadRef } = ctx;
    const stop = observeResize(element, () => {
      clearTimeout(settled);
      settled = setTimeout(
        () =>
          rememberAskPlace(threadRef, {
            requestId,
            createdAt: ask.createdAt,
            height: element.offsetHeight,
          }),
        SETTLED_MS,
      );
    });
    return () => {
      clearTimeout(settled);
      stop();
    };
  });

  const openTask = ask.waited ? () => ctx.onOpenThread(threadId, environmentId) : undefined;
  const chooseThis = () => {
    if (ctx.threadRef !== null) {
      patchThreadAsks(scopedThreadKey(ctx.threadRef), { chosen: requestId, focus: requestId });
    }
  };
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
      <Fold open={answered === null && open}>
        {asked === null ? null : (
          <OpenAskCard ask={asked} bot={bot} name={name} onOpenTask={openTask} />
        )}
      </Fold>
      <Fold open={answered === null && !open}>
        {asked === null ? null : <FoldedAskLine ask={asked} asker={asker} onOpen={chooseThis} />}
      </Fold>
      <Fold open={answered !== null}>
        {answered === null ? null : (
          <AnsweredRow
            ref={line}
            ask={answered}
            asker={asker}
            by={
              answered.byAgent
                ? "agent"
                : send?.status === "closed" && !send.here
                  ? "elsewhere"
                  : "person"
            }
            sending={send?.status === "sending"}
            draftKey={key}
            rowId={rowId}
            announced={wasOpen}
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

function OpenAskCard({
  ask,
  bot,
  name,
  onOpenTask,
}: {
  readonly ask: OpenAsk;
  readonly bot: Parameters<typeof QuestionCard>[0]["bot"];
  readonly name: string | null;
  readonly onOpenTask: (() => void) | undefined;
}) {
  const ctx = use(TimelineRowCtx);
  const threadKey = ctx.threadRef === null ? null : scopedThreadKey(ctx.threadRef);
  const takesFocus = useThreadAsks(threadKey, ({ focus }) => focus === ask.requestId);
  const time = <AskTime at={ask.createdAt} />;
  if (ask.kind === "approval") {
    return name === null || onOpenTask === undefined ? null : (
      <ApprovalCard
        item={ask.item}
        environmentId={ask.environmentId}
        bot={bot}
        name={name}
        time={time}
        onOpenTask={onOpenTask}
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
      time={time}
      cwd={ctx.markdownCwd}
      takesFocus={takesFocus}
      onFocusTaken={() => {
        if (threadKey !== null) patchThreadAsks(threadKey, { focus: null });
      }}
    />
  );
}

function FoldedAskLine({
  ask,
  asker,
  onOpen,
}: {
  readonly ask: OpenAsk;
  readonly asker: Parameters<typeof FoldedAsk>[0]["asker"];
  readonly onOpen: () => void;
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
      onOpen={onOpen}
    />
  );
}

function AnsweredRow({
  ref,
  ask,
  asker,
  by,
  sending,
  draftKey,
  rowId,
  announced,
  onOpenTask,
}: Pick<Parameters<typeof AnsweredAsk>[0], "ref" | "ask" | "asker" | "onOpenTask"> & {
  readonly by: AnsweredBy;
  readonly sending: boolean;
  readonly draftKey: string;
  readonly rowId: string;
  /** It was waiting on this screen: a screen reader learns that it no longer does. */
  readonly announced: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const summary = useAnswerSummary(ask);
  const [expanded, setExpanded] = useState(() => ctx.workGroupViewState.expandedEntries.has(rowId));
  const kept = useUnsentAnswerText((state) => state[draftKey]);
  // A question that this window did not follow to its end leaves the text where it was typed.
  const typed = usePendingUserInputAnswers((state) => state[draftKey]);
  const unsent = kept ?? typedTexts(typed).join("\n\n");
  return (
    <div>
      <p role="status" className="sr-only">
        {announced ? gt`This question is answered` : null}
      </p>
      <AnsweredAsk
        ref={ref}
        ask={ask}
        asker={asker}
        by={by}
        summary={summary}
        time={<AskTime at={ask.answeredAt} />}
        // Find shows what it looks for.
        open={expanded || ctx.findActive}
        onToggle={() => {
          ctx.onToggleWorkEntry(rowId);
          if (expanded) ctx.workGroupViewState.expandedEntries.delete(rowId);
          else ctx.workGroupViewState.expandedEntries.add(rowId);
          setExpanded(!expanded);
        }}
        onOpenTask={onOpenTask}
      />
      {/* While an answer leaves, nobody knows yet that it did not. */}
      {unsent === "" || sending || isGiven(unsent, ask) ? null : (
        <div className={asker.bot === null ? "ps-1 pt-0.5 pb-2" : "ps-7.5 pt-0.5 pb-2"}>
          <UnsentText
            text={unsent}
            onErase={() => {
              forgetUnsentText(draftKey);
              forgetAnswerDraft(draftKey);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Whether the answer has this text already, as when only the word that it arrived was lost. */
const isGiven = (text: string, ask: Extract<ConversationAsk, { kind: "answered" }>) =>
  Object.values(ask.answers ?? {})
    .filter((answer) => typeof answer === "string")
    .map((answer) => answer.trim())
    .join("\n\n") === text;

function AskTime({ at }: { readonly at: string }) {
  const { timestampFormat } = use(TimelineRowCtx);
  const m = useMessages();
  return (
    <SharedTooltipTrigger
      render={<span />}
      label={formatChatTimestampTooltip(at, timestampFormat, m)}
    >
      {formatDayAwareTimestamp(at, timestampFormat, undefined, undefined, m)}
    </SharedTooltipTrigger>
  );
}
